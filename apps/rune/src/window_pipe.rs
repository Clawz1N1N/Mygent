//! Private stdio transport for the bundled controller. No listener or external JS runtime.
use super::{Outcome, Target, Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex},
    time::Duration,
};
const SCRIPT: &str = include_str!("../../../tools/control-worker.py");
const PYTHON: &str =
    "Set MYGENT_PYTHON to a Python 3.11+ executable with the control dependencies.";
const LOST: &str = "Window controller disconnected. Close this panel and reconnect.";
struct Channel {
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    frame: Option<String>,
    seq: u64,
}
pub struct Worker {
    _lifetime: std::sync::mpsc::Sender<()>,
    child: Mutex<Child>,
    channel: Mutex<Channel>,
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.stop()
    }
}
impl Worker {
    pub fn stop(&self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    pub fn start() -> Outcome<(Arc<Self>, Vec<Target>)> {
        #[cfg(target_os = "linux")]
        if std::env::var("XDG_SESSION_TYPE").is_ok_and(|v| v == "wayland")
            || (std::env::var_os("XDG_SESSION_TYPE").is_none()
                && std::env::var_os("WAYLAND_DISPLAY").is_some())
        {
            return Err("Wayland requires the browser sharing picker.".into());
        }
        Self::spawn(Self::python()?, SCRIPT)
    }
    fn python() -> Outcome<PathBuf> {
        std::env::var_os("MYGENT_PYTHON")
            .map(PathBuf::from)
            .or_else(|| {
                let name = if cfg!(windows) {
                    "python.exe"
                } else {
                    "python3"
                };
                std::env::split_paths(&std::env::var_os("PATH")?)
                    .filter(|p| p.is_absolute())
                    .map(|p| p.join(name))
                    .find(|p| p.is_file())
            })
            .filter(|p| p.is_absolute() && p.is_file())
            .ok_or_else(|| PYTHON.into())
    }
    fn spawn(path: PathBuf, source: &str) -> Outcome<(Arc<Self>, Vec<Target>)> {
        let mut cmd = Command::new(path);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd
            .args(["-I", "-B", "-u", "-X", "utf8", "-c", source])
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .envs(
                [
                    "SystemRoot",
                    "WINDIR",
                    "PATH",
                    "TEMP",
                    "TMP",
                    "HOME",
                    "DISPLAY",
                    "XAUTHORITY",
                    "USERPROFILE",
                    "LOCALAPPDATA",
                    "APPDATA",
                    "LANG",
                    "TMPDIR",
                ]
                .iter()
                .filter_map(|k| std::env::var_os(k).map(|v| (*k, v))),
            )
            .spawn()
            .map_err(|_| PYTHON)?;
        let input = child.stdin.take().unwrap();
        let output = BufReader::new(child.stdout.take().unwrap());
        let (done, until) = std::sync::mpsc::channel();
        let worker = Arc::new(Self {
            _lifetime: done.clone(),
            child: Mutex::new(child),
            channel: Mutex::new(Channel {
                input,
                output,
                frame: None,
                seq: 0,
            }),
        });
        let weak = Arc::downgrade(&worker);
        std::thread::spawn(move || {
            if until.recv_timeout(Duration::from_secs(65)).is_ok() {
                let _ = until.recv_timeout(Duration::from_secs(300));
            }
            if let Some(worker) = weak.upgrade() {
                worker.stop()
            }
        });
        let (head, _) = worker
            .channel
            .lock()
            .map_err(|_| LOST)?
            .call(json!({"op":"start"}))?;
        done.send(()).map_err(|_| LOST)?;
        let targets: Vec<Target> =
            serde_json::from_value(head["targets"].clone()).map_err(|_| LOST)?;
        if targets.is_empty() {
            return Err("No windows available.".into());
        }
        Ok((worker, targets))
    }
    pub fn frame(
        &self,
        target: &str,
        previous: Option<&str>,
    ) -> Outcome<(String, Option<Vec<u8>>)> {
        let mut ch = self.channel.lock().map_err(|_| LOST)?;
        let reuse = previous.is_some() && previous == ch.frame.as_deref();
        ch.frame = None;
        ch.capture(json!({"op":"frame","target":target,"reuse":reuse}), reuse)
    }
    pub fn act_frame(
        &self,
        target: &str,
        id: &str,
        actions: Vec<Value>,
    ) -> Outcome<(String, Option<Vec<u8>>)> {
        let mut ch = self.channel.lock().map_err(|_| LOST)?;
        if ch.frame.as_deref() != Some(id) {
            return Err("Refresh this window before acting.".into());
        }
        ch.frame = None;
        // Single-use ticket and one round trip. Never fall back to replaying
        // input if we lose the pipe between the action and capture.
        ch.capture(
            json!({"op":"act_frame","target":target,"actions":actions}),
            true,
        )
    }
}
impl Channel {
    fn capture(&mut self, request: Value, reuse: bool) -> Outcome<(String, Option<Vec<u8>>)> {
        let (head, bytes) = self.call(request)?;
        let payload = match (head["unchanged"] == true, bytes.is_empty()) {
            (true, true) if reuse => None,
            (false, false) => Some(bytes),
            _ => return Err(LOST.into()),
        };
        self.seq += 1;
        let id = self.seq.to_string();
        self.frame = Some(id.clone());
        Ok((id, payload))
    }
    fn call(&mut self, request: Value) -> Outcome<(Value, Vec<u8>)> {
        writeln!(self.input, "{request}").map_err(|_| LOST)?;
        let mut line = String::new();
        self.output
            .by_ref()
            .take(256 * 1024)
            .read_line(&mut line)
            .map_err(|_| LOST)?;
        let header: Value = serde_json::from_str(&line).map_err(|_| LOST)?;
        if let Some(e) = header["error"].as_str() {
            return Err(e.to_owned());
        }
        let len = header["size"]
            .as_u64()
            .filter(|&n| n <= 4 * 1024 * 1024)
            .ok_or(LOST)?;
        let mut data = vec![0; len as usize];
        self.output.read_exact(&mut data).map_err(|_| LOST)?;
        Ok((header, data))
    }
}
#[test]
#[ignore = "Uses Python and Pillow with a synthetic, input-free desktop."]
fn direct_pipe() {
    let path = Worker::python().expect("Python for synthetic desktop");
    let source = SCRIPT.replace(
        "if __name__ == \"__main__\":",
        r#"
class Fake:
    def windows(self):return [(1,"Synthetic")]
    def foreground(self,t):return True
    def bounds(self,t):return (0,0,12,10)
    def capture(self,t,w,h):return Image.new("RGB",(w,h))
    def ready(self):pass
    def key(self,k):assert k=="tab"
Windows=Mac=X11=Fake
consent=lambda:None
if __name__ == "__main__":"#,
    );
    assert_ne!(source, SCRIPT);
    let (worker, targets) = Worker::spawn(path, &source).unwrap();
    let (id, data) = worker.frame(&targets[0].id, None).unwrap();
    assert!(data.unwrap().starts_with(&[255, 216]));
    let (renewed, data) = worker
        .act_frame(&targets[0].id, &id, vec![json!({"type":"key","key":"tab"})])
        .unwrap();
    assert!(worker.act_frame(&targets[0].id, &id, vec![]).is_err());
    assert_ne!(renewed, id);
    assert!(data.is_none());
    assert!(
        worker
            .act_frame(
                &targets[0].id,
                &renewed,
                vec![json!({"type":"key","key":"tab"})]
            )
            .is_ok()
    );
    worker.stop()
}
