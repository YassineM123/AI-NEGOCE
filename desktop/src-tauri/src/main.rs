// Desktop shell for the Intelligence Suite (/suite).
// It starts the local sandbox services through scripts/launch.mjs when they are not already
// running, then shows the suite. No Tauri command is exposed to the page.
// It needs this repository and Node.js on the computer: it is not a standalone package.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs::{self, File},
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The launcher, only when this application started it.
#[derive(Default)]
struct Services(Mutex<Option<Child>>);

/// Repository folder: the one this binary was built from, unless AI_NEGOCE_ROOT says otherwise.
fn project_root() -> PathBuf {
    std::env::var_os("AI_NEGOCE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(".."))
}

fn portal_port() -> u16 {
    std::env::var("AI_NEGOCE_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8444)
}

/// True once the portal answers and its API reports a ready database.
fn ready(port: u16) -> bool {
    let request = || -> std::io::Result<bool> {
        let address = SocketAddr::from(([127, 0, 0, 1], port));
        let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2))?;
        stream.set_read_timeout(Some(Duration::from_secs(5)))?;
        write!(stream, "GET /api/v1/readyz HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")?;
        let mut head = [0u8; 12];
        stream.read_exact(&mut head)?;
        Ok(&head == b"HTTP/1.1 200")
    };
    request().unwrap_or(false)
}

fn start_services(root: &Path, log: &Path) -> std::io::Result<Child> {
    fs::create_dir_all(log.parent().unwrap())?;
    let output = File::create(log)?;
    Command::new("node")
        .args(["scripts/launch.mjs", "--no-open", "--stop-on-stdin-close"])
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(output.try_clone()?)
        .stderr(output)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
}

fn wait_until_ready(app: &AppHandle, port: u16) -> Result<(), String> {
    if ready(port) {
        return Ok(());
    }
    let root = project_root();
    if !root.join("scripts/launch.mjs").exists() {
        return Err(format!("Dossier du projet introuvable :\n{}", root.display()));
    }
    let log = root.join("var/launcher/desktop.log");
    let child = start_services(&root, &log)
        .map_err(|e| format!("Impossible de lancer Node.js (version 22 ou plus requise).\n{e}"))?;
    *app.state::<Services>().0.lock().unwrap() = Some(child);

    // The first run downloads dependencies, so the limit is generous; a failure exits at once.
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(30 * 60) {
        if ready(port) {
            return Ok(());
        }
        let exited = match app.state::<Services>().0.lock().unwrap().as_mut() {
            Some(child) => child.try_wait().ok().flatten().is_some(),
            None => return Ok(()), // the application is closing
        };
        if exited {
            return Err(format!("Les services n'ont pas démarré. Détails :\n{}", log.display()));
        }
        thread::sleep(Duration::from_secs(1));
    }
    Err(format!("Les services ne répondent pas. Détails :\n{}", log.display()))
}

fn open_suite(app: &AppHandle, window: &WebviewWindow) {
    let port = portal_port();
    let result = wait_until_ready(app, port).and_then(|()| {
        let url = Url::parse(&format!("http://127.0.0.1:{port}/suite?connect=sandbox")).unwrap();
        window.navigate(url).map_err(|e| e.to_string())
    });
    if let Err(message) = result {
        // {:?} yields a quoted, escaped literal; the message holds only our text and local paths.
        let _ = window.eval(format!(
            "document.body.className='failed';document.getElementById('status').textContent={message:?}"
        ));
    }
}

/// Closing the launcher's stdin asks it to stop what it started, database included.
fn stop_services(app: &AppHandle) {
    let Some(mut child) = app.state::<Services>().0.lock().unwrap().take() else { return };
    drop(child.stdin.take());
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(20) {
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .manage(Services::default())
        .setup(|app| {
            let portal = |url: &Url| url.host_str() == Some("127.0.0.1") && url.port() == Some(portal_port());
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("AI-NÉGOCE Intelligence Suite")
                .inner_size(1360.0, 860.0)
                .min_inner_size(720.0, 560.0)
                .center()
                // Only the loading page, the local portal and its file exports may be shown.
                .on_navigation(move |url| {
                    portal(url) || url.scheme() == "blob" || url.host_str() == Some("tauri.localhost")
                })
                .on_new_window(move |url, _| {
                    if portal(&url) { NewWindowResponse::Allow } else { NewWindowResponse::Deny }
                })
                .build()?;
            let handle = app.handle().clone();
            thread::spawn(move || open_suite(&handle, &window));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("AI-NEGOCE could not start");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            stop_services(app);
        }
    });
}
