// Desktop shell for the standalone Intelligence Suite mock-up.
// No command is exposed to the page: it runs offline on its embedded fictional data.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("AI-NEGOCE could not start");
}
