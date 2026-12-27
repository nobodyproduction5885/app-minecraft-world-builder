#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{fs, io::{Read, Write}, path::Path};
use base64::{Engine as _, engine::general_purpose::STANDARD};

const MAX_MANIFEST: usize = 131_072;
const MAX_PNG: usize = 8 * 1024 * 1024;
const MAX_PACK: usize = 16 * 1024 * 1024;

fn no_links(path: &Path) -> Result<(), String> {
    for ancestor in path.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() { return Err("Symbolic-link traversal is not allowed.".into()); }
                #[cfg(windows)] {
                    use std::os::windows::fs::MetadataExt;
                    if metadata.file_attributes() & 0x400 != 0 { return Err("Reparse-point traversal is not allowed. Choose a local folder.".into()); }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

fn native_file_limit(name: &str) -> Result<usize, String> {
    if name.len() < 6 || name.len() > 120 ||
        !name.as_bytes().iter().all(|c| c.is_ascii_alphanumeric() || matches!(*c, b'.' | b'-' | b'_')) ||
        !name.as_bytes()[0].is_ascii_alphanumeric() {
        return Err("Native file names must be simple ASCII names up to 120 bytes.".into());
    }
    match Path::new(name).extension().and_then(|x| x.to_str()).unwrap_or("") {
        "json" => Ok(MAX_MANIFEST),
        "png" => Ok(MAX_PNG),
        "mcpack" => Ok(MAX_PACK),
        _ => Err("Only JSON manifests, MCPACK exports and PNG snapshots can be saved.".into()),
    }
}

fn decode_bounded(name: &str, data_b64: &str) -> Result<Vec<u8>, String> {
    let max_bytes = native_file_limit(name)?;
    if data_b64.len() > max_bytes.div_ceil(3) * 4 {
        return Err("Native payload exceeds the allowed encoded-byte budget.".into());
    }
    let bytes=STANDARD.decode(data_b64).map_err(|_| "Native payload is not valid base64.".to_string())?;
    if bytes.len() > max_bytes {
        return Err("Native payload exceeds its file-type byte budget.".into());
    }
    Ok(bytes)
}

#[tauri::command]
fn open_manifest() -> Result<Option<String>, String> {
    let Some(path) = rfd::FileDialog::new().add_filter("World manifest", &["json"]).pick_file() else { return Ok(None); };
    no_links(&path)?;
    let mut file=fs::File::open(&path).map_err(|e| e.to_string())?;
    let meta=file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_MANIFEST as u64 {
        return Err("A manifest must be a regular JSON file of at most 128 KiB.".into());
    }
    // Bound the read itself, including a file that grows after metadata inspection.
    let mut limited=file.take((MAX_MANIFEST+1) as u64);
    let mut buf=Vec::new();
    limited.read_to_end(&mut buf).map_err(|e| e.to_string())?;
    if buf.len() > MAX_MANIFEST { return Err("Manifest changed or exceeded its byte budget.".into()); }
    let text=String::from_utf8(buf).map_err(|_| "A manifest must contain UTF-8 text.".to_string())?;
    Ok(Some(text))
}

#[tauri::command]
fn save_file(name: String, data_b64: String) -> Result<Option<String>, String> {
    // Validate and decode completely BEFORE presenting the file-picker or writing bytes.
    let bytes=decode_bounded(&name,&data_b64)?;
    let extension=Path::new(&name).extension().and_then(|x| x.to_str()).unwrap_or("");
    let Some(path)=rfd::FileDialog::new().set_file_name(&name).add_filter("World Builder file",&[extension]).save_file() else {return Ok(None);};
    no_links(&path)?;
    if path.extension().and_then(|x|x.to_str())!=Some(extension) {
        return Err("The chosen filename has the wrong extension.".into());
    }
    // Exclusive create even after a dialog confirmation. Never overwrite an existing file.
    let mut file=fs::OpenOptions::new().write(true).create_new(true).open(&path)
        .map_err(|e|format!("Choose a new filename; existing files are preserved. {e}"))?;
    if let Err(error)=file.write_all(&bytes).and_then(|_|file.sync_all()){
        drop(file);
        let _=fs::remove_file(&path); // Only the new file owned by this invocation.
        return Err(error.to_string());
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_bad_names() {
        for name in ["../foo.mcpack","foo.exe","name:bad.png",".hidden.json","foo/other.json","foo.mcworld"] {
            assert!(native_file_limit(name).is_err(),"{name}");
        }
        assert_eq!(native_file_limit("four-base-war.mcpack").unwrap(),MAX_PACK);
        assert_eq!(native_file_limit("preview.png").unwrap(),MAX_PNG);
    }
    #[test]
    fn rejects_malformed_and_oversized_requests_before_dialog() {
        assert!(decode_bounded("test.mcpack","###").is_err());
        assert!(decode_bounded("test.json",&"A".repeat((MAX_MANIFEST.div_ceil(3)*4)+1)).is_err());
        assert!(decode_bounded("test.mcpack",&STANDARD.encode(vec![0_u8;MAX_PACK+1])).is_err());
    }
    #[test]
    fn decodes_binary_exactly() {
        let bytes=[0_u8,255,1,128,254,10,0,3];
        assert_eq!(decode_bounded("test.mcpack",&STANDARD.encode(bytes)).unwrap(),bytes);
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_manifest, save_file])
        .run(tauri::generate_context!())
        .expect("World Builder native shell could not start");
}
