#!/usr/bin/env bash
# Crée les labels du dépôt, les applique aux issues de la roadmap, puis crée
# le tableau GitHub Projects « Notylus — Roadmap », le lie au dépôt et y ajoute
# toutes les issues ouvertes. Le script peut être relancé sans risque.
#
# Prérequis : GitHub CLI connecté avec le droit `project`, et jq
#   gh auth login && gh auth refresh -s project
set -euo pipefail

OWNER="${OWNER:-MrBiggleux}"
REPO="${REPO:-notylus}"
TITLE="${TITLE:-Notylus — Roadmap}"

# --- Labels : domaines, phases et types utilisés par les issues et les modèles ---
while IFS='|' read -r name color description; do
  gh label create "$name" --repo "$OWNER/$REPO" --color "$color" --description "$description" --force >/dev/null
done <<'LABELS'
area: editor|5319e7|Éditeur de documents
area: ink|d93f0b|Encre et stylet
area: ui|fbca04|Interface et thèmes
area: ai|8a63d2|Intelligence artificielle
area: connectors|0e8a16|Connecteurs et intégrations
area: storage|1d76db|Stockage, recherche et synchronisation
area: mobile|c2e0c6|Android et iOS
area: ci|bfdadc|Build, CI et distribution
phase: mvp|b60205|Nécessaire à un usage quotidien
phase: beta|e99695|Fonctionnalités distinctives
phase: 1.0|f9d0c4|Distribution soignée
type: bug|d73a4a|Quelque chose ne fonctionne pas
type: feature|a2eeef|Nouvelle fonctionnalité
LABELS

# Applique les labels d'après le préfixe du titre ([Encre]…) et la ligne « **Phase :** … ».
gh issue list --repo "$OWNER/$REPO" --state open --limit 500 --json number,title,body |
  jq -r '.[] | [.number, .title, ((.body // "") | capture("\\*\\*Phase :\\*\\* (?<p>[^ \n·]+)").p // "")] | @tsv' |
  while IFS=$'\t' read -r issue title phase; do
    labels=()
    case "$title" in
      "[Éditeur]"*) labels+=("area: editor") ;;
      "[Encre]"*) labels+=("area: ink") ;;
      "[Interface]"*) labels+=("area: ui") ;;
      "[IA]"*) labels+=("area: ai") ;;
      "[Connecteurs]"*) labels+=("area: connectors") ;;
      "[Stockage]"*) labels+=("area: storage") ;;
      "[Mobile]"*) labels+=("area: mobile") ;;
      "[Build]"*) labels+=("area: ci") ;;
    esac
    case "$phase" in
      MVP) labels+=("phase: mvp") ;;
      Bêta) labels+=("phase: beta") ;;
      1.0) labels+=("phase: 1.0") ;;
    esac
    for label in "${labels[@]}"; do
      gh issue edit "$issue" --repo "$OWNER/$REPO" --add-label "$label" >/dev/null
    done
  done

# --- Tableau GitHub Projects ---
number=$(gh project list --owner "$OWNER" --format json --jq ".projects[] | select(.title == \"$TITLE\") | .number" | head -n 1)
if [[ -z "$number" ]]; then
  number=$(gh project create --owner "$OWNER" --title "$TITLE" --format json --jq .number)
  echo "Projet créé : #$number"
fi

gh project link "$number" --owner "$OWNER" --repo "$OWNER/$REPO" || true

# Champ « Phase » pour regrouper les issues par jalon de la roadmap.
gh project field-create "$number" --owner "$OWNER" --name "Phase" --data-type SINGLE_SELECT \
  --single-select-options "MVP,Bêta,1.0,Plus tard" 2>/dev/null || true

gh issue list --repo "$OWNER/$REPO" --state open --limit 500 --json url --jq '.[].url' |
  while read -r url; do
    gh project item-add "$number" --owner "$OWNER" --url "$url" >/dev/null && echo "Ajoutée : $url"
  done

url="https://github.com/users/$OWNER/projects/$number"
echo
echo "Tableau prêt : $url"
echo "Pour l'ajout automatique des nouvelles issues :"
echo "  gh variable set PROJECT_URL --repo $OWNER/$REPO --body $url"
echo "  gh secret set PROJECT_TOKEN --repo $OWNER/$REPO   # jeton avec les droits project + repo"
