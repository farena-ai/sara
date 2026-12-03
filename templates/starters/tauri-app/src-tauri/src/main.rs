// The Rust side: one command the page can call.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn greeting(name: &str) -> String {
    format!("Hello, {}! This came from Rust.", name)
}

#[tauri::command]
fn greet(name: &str) -> String {
    greeting(name)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![greet])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}

#[cfg(test)]
mod tests {
    #[test]
    fn greets() {
        assert_eq!(super::greeting("Alex"), "Hello, Alex! This came from Rust.");
    }
}
