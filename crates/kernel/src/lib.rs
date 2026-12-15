mod content;
pub mod registry;
#[cfg(target_arch = "wasm32")]
mod wasm;
use registry::Module;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub const MAX_REQUEST: usize = 2 * 1024 * 1024;
pub const fn kernel_version() -> u32 {
    1
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    Authorize {
        module: Module,
        effect: String,
    },
    Skill {
        text: String,
    },
    Compose {
        modules: Vec<Module>,
        #[serde(default)]
        instructions: String,
        #[serde(default)]
        memory: String,
        #[serde(default)]
        skill: String,
    },
    Resolve {
        modules: Vec<Module>,
    },
    Replay {
        events: Vec<Value>,
    },
}

fn handle(data: &[u8]) -> Result<Value, String> {
    if data.len() > MAX_REQUEST {
        return Err("Запит понад 2 MiB".into());
    }
    let req = serde_json::from_slice(data).map_err(|_| "Невідомий або некоректний запит")?;
    match req {
        Request::Authorize { module, effect } => {
            let profile = [
                "attachment.read",
                "text.transform",
                "sandbox.test",
                "project.write",
                "network.send",
                "screen.input",
            ]
            .into_iter()
            .map(str::to_owned)
            .collect();
            let modules = registry::resolve(vec![module])?;
            let decision = registry::authorize(&modules[0], &profile, &effect);
            Ok(json!(match decision {
                registry::Decision::Allow => "allow",
                registry::Decision::Confirm => "confirm",
                registry::Decision::Deny => "deny",
            }))
        }
        Request::Skill { text } => content::skill(&text),
        Request::Compose {
            modules,
            instructions,
            memory,
            skill,
        } => content::compose(modules, instructions, memory, skill),
        Request::Resolve { modules } => Ok(json!(registry::resolve(modules)?)),
        Request::Replay { events } => {
            let mut hash = Sha256::new();
            for event in &events {
                let bytes = serde_json::to_vec(event).map_err(|_| "Невірна подія")?;
                hash.update((bytes.len() as u64).to_be_bytes());
                hash.update(bytes)
            }
            Ok(json!({"count":events.len(),"digest":format!("{:x}",hash.finalize())}))
        }
    }
}
pub fn dispatch(data: &[u8]) -> Vec<u8> {
    let out = match handle(data) {
        Ok(value) => json!({"ok":value}),
        Err(reason) => json!({"error":reason}),
    };
    out.to_string().into_bytes()
}
