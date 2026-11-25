//! Sessions MCP : un échange JSON-RPC sur un flux ligne à ligne (stdio, ou un flux en mémoire
//! dans les tests) ou en « Streamable HTTP » ([`super::http`]).

use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use bestiaire_connectors::{Error, ErrorCode, Result};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};

use super::protocol::{answer, classify, Incoming};

/// Taille maximale d'un message reçu (octets).
pub const MAX_MESSAGE: u64 = 16 * 1024 * 1024;
/// Fin de la sortie d'erreur d'un serveur gardée pour expliquer un échec (octets).
const STDERR_TAIL: usize = 2000;

/// Échange JSON-RPC : une demande et sa réponse, ou une notification.
#[async_trait]
pub trait Rpc: Send {
    async fn call(&mut self, method: &str, params: Value, wait: Duration) -> Result<Value>;
    async fn notify(&mut self, method: &str, params: Value) -> Result<()>;
    /// Fin de session (HTTP : `DELETE` ; stdio : le processus est arrêté en fin de vie).
    async fn close(&mut self) {}
}

/// Session sur un flux ligne à ligne : un message JSON par ligne, dans les deux sens.
pub struct LineSession<R, W> {
    reader: BufReader<R>,
    writer: W,
    next_id: u64,
    /// Fin de la sortie d'erreur du processus, pour les messages d'échec.
    stderr: Arc<Mutex<String>>,
    /// Processus du serveur : arrêté quand la session est abandonnée (`kill_on_drop`).
    _child: Option<Child>,
}

impl<R: AsyncRead + Unpin + Send, W: AsyncWrite + Unpin + Send> LineSession<R, W> {
    pub fn new(reader: R, writer: W) -> Self {
        Self {
            reader: BufReader::new(reader),
            writer,
            next_id: 1,
            stderr: Arc::default(),
            _child: None,
        }
    }

    async fn send(&mut self, message: &Value) -> Result<()> {
        let mut line = message.to_string();
        line.push('\n');
        self.writer
            .write_all(line.as_bytes())
            .await
            .map_err(|e| self.stopped(e))?;
        self.writer.flush().await.map_err(|e| self.stopped(e))
    }

    fn stopped(&self, detail: impl std::fmt::Display) -> Error {
        let tail = self.stderr.lock().map(|s| s.clone()).unwrap_or_default();
        let detail = if tail.trim().is_empty() {
            detail.to_string()
        } else {
            format!("{detail} — {}", tail.trim())
        };
        Error::failed(format!("le serveur MCP s'est arrêté : {detail}"))
    }

    /// Ligne suivante (sans la fin de ligne) ; `None` à la fin du flux.
    async fn read_line(&mut self) -> Result<Option<String>> {
        let mut buffer = Vec::new();
        let read = (&mut self.reader)
            .take(MAX_MESSAGE)
            .read_until(b'\n', &mut buffer)
            .await
            .map_err(|e| self.stopped(e))?;
        if read == 0 {
            return Ok(None);
        }
        if buffer.last() != Some(&b'\n') && read as u64 >= MAX_MESSAGE {
            return Err(Error::new(ErrorCode::TooLarge).subject("MCP").detail(MAX_MESSAGE));
        }
        Ok(Some(String::from_utf8_lossy(&buffer).trim().to_owned()))
    }
}

#[async_trait]
impl<R: AsyncRead + Unpin + Send, W: AsyncWrite + Unpin + Send> Rpc for LineSession<R, W> {
    async fn call(&mut self, method: &str, params: Value, wait: Duration) -> Result<Value> {
        let id = self.next_id;
        self.next_id += 1;
        self.send(&super::protocol::request(id, method, params)).await?;
        let exchange = async {
            loop {
                let Some(line) = self.read_line().await? else {
                    return Err(self.stopped("fin de la sortie"));
                };
                // Une ligne qui n'est pas du JSON (journal écrit au mauvais endroit) est ignorée.
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                match classify(&message) {
                    Incoming::Response { id: got, result } if got == id => return result,
                    Incoming::Request { id, method } => self.send(&answer(&id, &method)).await?,
                    _ => {}
                }
            }
        };
        tokio::time::timeout(wait, exchange)
            .await
            .map_err(|_| Error::new(ErrorCode::Timeout).subject(method.to_owned()))?
    }

    async fn notify(&mut self, method: &str, params: Value) -> Result<()> {
        self.send(&super::protocol::notification(method, params)).await
    }
}

/// Commande à lancer : sous Windows, un nom sans extension (`npx`, `uvx`) passe par `cmd /C`,
/// qui trouve les scripts `.cmd` ; la fenêtre de console n'apparaît pas.
fn command(program: &str, args: &[String]) -> Command {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut command = if std::path::Path::new(program).extension().is_none() {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(program);
            c
        } else {
            Command::new(program)
        };
        command.args(args).creation_flags(CREATE_NO_WINDOW);
        command
    }
    #[cfg(not(windows))]
    {
        let mut command = Command::new(program);
        command.args(args);
        command
    }
}

/// Lance un serveur stdio (sans interpréteur de commandes : aucun argument n'est interprété) et
/// ouvre une session sur son entrée et sa sortie.
pub fn spawn(
    program: &str,
    args: &[String],
    env: &[(String, String)],
) -> Result<LineSession<tokio::process::ChildStdout, tokio::process::ChildStdin>> {
    let mut child = command(program, args)
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| Error::failed(format!("impossible de lancer « {program} » : {e}")))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| Error::failed("entrée du serveur indisponible"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| Error::failed("sortie du serveur indisponible"))?;
    let mut session = LineSession::new(stdout, stdin);
    if let Some(mut stderr) = child.stderr.take() {
        let tail = session.stderr.clone();
        tokio::spawn(async move {
            let mut chunk = [0u8; 1024];
            while let Ok(n) = stderr.read(&mut chunk).await {
                if n == 0 {
                    break;
                }
                if let Ok(mut tail) = tail.lock() {
                    tail.push_str(&String::from_utf8_lossy(&chunk[..n]));
                    if tail.len() > STDERR_TAIL {
                        let cut = tail.len() - STDERR_TAIL;
                        let cut = (cut..tail.len()).find(|i| tail.is_char_boundary(*i)).unwrap_or(0);
                        tail.drain(..cut);
                    }
                }
            }
        });
    }
    session._child = Some(child);
    Ok(session)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::{duplex, split};

    /// Faux serveur en mémoire : il journalise sur la sortie, pose une question (`ping`), puis
    /// répond.
    #[tokio::test]
    async fn line_session_answers_server_requests_and_skips_noise() {
        let (client, server) = duplex(64 * 1024);
        let (client_read, client_write) = split(client);
        let (server_read, mut server_write) = split(server);
        let fake = tokio::spawn(async move {
            let mut lines = BufReader::new(server_read).lines();
            let request: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(request["method"], "tools/list");
            server_write.write_all(b"journal au mauvais endroit\n").await.unwrap();
            server_write
                .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\"}\n")
                .await
                .unwrap();
            server_write
                .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":\"s1\",\"method\":\"ping\"}\n")
                .await
                .unwrap();
            let pong: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(pong["id"], "s1");
            let reply = json!({ "jsonrpc": "2.0", "id": request["id"], "result": { "tools": [] } });
            server_write.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
            // Puis le serveur s'arrête.
        });
        let mut session = LineSession::new(client_read, client_write);
        let result = session
            .call("tools/list", json!({}), Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(result, json!({ "tools": [] }));
        fake.await.unwrap();
        let error = session
            .call("tools/list", json!({}), Duration::from_secs(5))
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Failed);
    }

    #[tokio::test]
    async fn silent_server_times_out() {
        let (client, _server) = duplex(1024);
        let (r, w) = split(client);
        let mut session = LineSession::new(r, w);
        let error = session
            .call("initialize", json!({}), Duration::from_millis(50))
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Timeout);
    }

    /// (Sous Windows, `cmd /C` démarre toujours : l'échec vient ensuite, à la première demande.)
    #[cfg(not(windows))]
    #[tokio::test]
    async fn missing_program_is_explained() {
        let Err(error) = spawn("inkoi-programme-introuvable", &[], &[]) else {
            panic!("échec attendu");
        };
        assert_eq!(error.code, ErrorCode::Failed);
        assert!(error.detail.unwrap().contains("inkoi-programme-introuvable"));
    }
}
