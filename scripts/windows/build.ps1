<#
.SYNOPSIS
  Compile Inkoi sous Windows avec la transcription locale (whisper.cpp), sans préparer le terminal.

.DESCRIPTION
  whisper-rs-sys génère ses liaisons C par bindgen (libclang). Pour cela, clang doit trouver :
    - ses propres en-têtes (stdbool.h…), fournis par LLVM ;
    - ceux de Visual Studio (vcruntime.h…) et du SDK Windows (corecrt.h, stdio.h…).
  Sinon, bindgen échoue (« 'vcruntime.h' file not found », « 'stdbool.h' file not found ») et
  whisper-rs-sys reprend ses liaisons fournies, faites sous Linux : erreur « attempt to compute
  `12_usize - 16_usize` » sur `_G_fpos_t` ou `_IO_FILE`.

  Ce script, lancé depuis n'importe quel PowerShell :
    1. trouve Visual Studio (vswhere) et charge son environnement C++ x64 (Enter-VsDevShell),
       comme le « Developer PowerShell » ;
    2. trouve LLVM (C:\Program Files\LLVM, ou les outils Clang de Visual Studio) et son dossier
       d'en-têtes ;
    3. donne à bindgen tous les dossiers d'en-têtes (BINDGEN_EXTRA_CLANG_ARGS), et le CMake de
       Visual Studio (CMAKE, 4.2 ou plus récent pour Visual Studio 2026) ;
    4. efface les liaisons gardées en cache (-Clean), puis lance la compilation.

.PARAMETER Dev
  Lance l'application en développement (npm run app) au lieu de produire les installateurs.

.PARAMETER Clean
  Efface d'abord whisper-rs-sys (cargo clean -p whisper-rs-sys, avec et sans --release) : à
  faire une fois après une erreur « attempt to compute … » ou un changement d'outils.

.PARAMETER Check
  Affiche seulement ce qui a été trouvé, sans compiler.

.PARAMETER Persist
  Garde CMAKE, LIBCLANG_PATH et BINDGEN_EXTRA_CLANG_ARGS pour les prochains terminaux (setx).
  Rarement utile : ce script les recalcule à chaque lancement.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\windows\build.ps1 -Clean
  npm run app:build:windows -- -Clean
#>
[CmdletBinding()]
param(
  [switch]$Dev,
  [switch]$Clean,
  [switch]$Check,
  [switch]$Persist
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')

function Write-Step([string]$text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Found([string]$name, [string]$value) { Write-Host ("    {0,-26} {1}" -f $name, $value) }
function Stop-Build([string]$text) { Write-Host "ERREUR : $text" -ForegroundColor Red; exit 1 }
# bindgen découpe BINDGEN_EXTRA_CLANG_ARGS comme un shell : chemins entre guillemets, barres obliques.
function Quote([string]$path) { '"' + ($path -replace '\\', '/') + '"' }

# --- 1. Visual Studio et son environnement C++ -----------------------------------------------------
Write-Step 'Visual Studio'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (-not (Test-Path $vswhere)) { Stop-Build "vswhere introuvable ($vswhere). Installez Visual Studio avec la charge « Développement Desktop en C++ »." }
$vs = & $vswhere -latest -prerelease -products * `
  -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { Stop-Build "Aucun Visual Studio avec les outils C++ x64 (composant « MSVC … build tools x64/x86 »)." }
Write-Found 'Installation' $vs

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
if (-not $env:VCToolsInstallDir) {
  # Même environnement que le « Developer PowerShell » : INCLUDE, LIB, PATH (cl, CMake de VS).
  Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
  Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation `
    -DevCmdArguments "-arch=$arch -host_arch=$arch -no_logo" | Out-Null
}
if (-not $env:VCToolsInstallDir -or -not $env:INCLUDE) { Stop-Build "L'environnement C++ de Visual Studio n'a pas pu être chargé." }
Write-Found 'Outils MSVC' $env:VCToolsInstallDir
$vcruntime = $env:INCLUDE -split ';' | Where-Object { $_ -and (Test-Path (Join-Path $_ 'vcruntime.h')) } | Select-Object -First 1
if (-not $vcruntime) { Stop-Build "vcruntime.h introuvable dans INCLUDE : réparez les outils C++ de Visual Studio." }
Write-Found 'vcruntime.h' $vcruntime

# --- 2. CMake (Visual Studio 2026 : CMake 4.2 ou plus récent) --------------------------------------
Write-Step 'CMake'
$vsCmake = Join-Path $vs 'Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
if (Test-Path $vsCmake) { $env:CMAKE = $vsCmake }
elseif (-not $env:CMAKE) {
  $cmd = Get-Command cmake -ErrorAction SilentlyContinue
  if (-not $cmd) { Stop-Build 'CMake introuvable : installez le composant « Outils CMake C++ » de Visual Studio.' }
  $env:CMAKE = $cmd.Source
}
Write-Found 'CMAKE' $env:CMAKE
Write-Found 'Version' ((& $env:CMAKE --version | Select-Object -First 1) -replace 'cmake version ', '')

# --- 3. LLVM / libclang et ses en-têtes --------------------------------------------------------------
Write-Step 'LLVM (libclang)'
$llvmCandidates = @(
  $env:LIBCLANG_PATH,
  (Join-Path $env:ProgramFiles 'LLVM\bin'),
  (Join-Path $vs 'VC\Tools\Llvm\x64\bin'),
  (Join-Path $vs 'VC\Tools\Llvm\bin')
) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'libclang.dll')) }
$llvmBin = $llvmCandidates | Select-Object -First 1
if (-not $llvmBin) { Stop-Build 'libclang.dll introuvable : winget install LLVM.LLVM (ou « Outils Clang C++ pour Windows » de Visual Studio).' }
$env:LIBCLANG_PATH = $llvmBin
Write-Found 'LIBCLANG_PATH' $llvmBin
# En-têtes propres à clang (stdbool.h…) : <llvm>\lib\clang\<version>\include, la plus récente.
# Get-Item (et non Get-ChildItem, qui listerait leur contenu) : les dossiers eux-mêmes.
$clangInclude = Get-Item (Join-Path (Split-Path $llvmBin -Parent) 'lib\clang\*\include') -ErrorAction SilentlyContinue |
  Where-Object { $_.PSIsContainer -and (Test-Path (Join-Path $_.FullName 'stdbool.h')) } |
  Sort-Object { $v = $_.Parent.Name; if ($v -notmatch '\.') { $v += '.0' }; try { [version]$v } catch { [version]'0.0' } } |
  Select-Object -Last 1
if (-not $clangInclude) { Stop-Build "En-têtes de clang introuvables sous $(Split-Path $llvmBin -Parent)\lib\clang : réinstallez LLVM en entier." }
Write-Found 'En-têtes de clang' $clangInclude.FullName

# --- 4. Arguments de bindgen : en-têtes de clang, puis ceux de Visual Studio et du SDK --------------
$includes = @($clangInclude.FullName) + ($env:INCLUDE -split ';' | Where-Object { $_ -and (Test-Path $_) })
$target = if ($arch -eq 'arm64') { 'aarch64-pc-windows-msvc' } else { 'x86_64-pc-windows-msvc' }
$env:BINDGEN_EXTRA_CLANG_ARGS = (@("--target=$target") + ($includes | ForEach-Object { '-isystem' + (Quote $_) })) -join ' '
Write-Step 'bindgen'
Write-Found 'Cible' $target
Write-Found 'Dossiers d''en-têtes' $includes.Count
$includes | ForEach-Object { Write-Host "      $_" }

if ($Persist) {
  Write-Step 'Variables gardées pour les prochains terminaux (setx)'
  setx CMAKE "$env:CMAKE" | Out-Null
  setx LIBCLANG_PATH "$env:LIBCLANG_PATH" | Out-Null
  setx BINDGEN_EXTRA_CLANG_ARGS "$env:BINDGEN_EXTRA_CLANG_ARGS" | Out-Null
}

if ($Check) { Write-Host 'Vérification terminée : rien n''a été compilé.' -ForegroundColor Green; exit 0 }

# --- 5. Compilation ----------------------------------------------------------------------------------
Push-Location $root
try {
  if ($Clean) {
    Write-Step 'Effacement des liaisons gardées en cache (whisper-rs-sys)'
    cargo clean -p whisper-rs-sys --release
    cargo clean -p whisper-rs-sys
  }
  if (-not (Test-Path 'node_modules')) { Write-Step 'npm install'; npm install; if ($LASTEXITCODE) { exit $LASTEXITCODE } }
  if ($Dev) { Write-Step 'npm run app'; npm run app }
  else { Write-Step 'npm run app:build'; npm run app:build }
  exit $LASTEXITCODE
}
finally { Pop-Location }
