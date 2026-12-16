//! No external providers. Simulate only the App Server messages used by the bridge.
use std::io::{self, BufRead};
fn main() {
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let (id, body) = if line.contains("\"method\":\"initialize\"") {
            (1, "{}")
        } else if line.contains("\"method\":\"account/read\"") {
            (2, r#"{"account":{"type":"chatgpt"}}"#)
        } else if line.contains("\"method\":\"model/list\"") {
            (3, r#"{"data":[{"model":"model-fixture"}]}"#)
        } else if line.contains("\"method\":\"account/rateLimits/read\"") {
            (3, r#"{"ordinaryUsageAllowed":true}"#)
        } else if line.contains("\"method\":\"thread/start\"") {
            (4, r#"{"thread":{"id":"thread"}}"#)
        } else if line.contains("\"method\":\"turn/start\"") {
            (5, r#"{"turn":{"id":"turn"}}"#)
        } else {
            continue;
        };
        println!("{{\"id\":{id},\"result\":{body}}}");
        if id == 5 {
            println!(
                "{}",
                r#"{"method":"item/completed","params":{"threadId":"thread","turnId":"turn","item":{"type":"agentMessage","text":"fixture ok"}}}"#
            );
            println!(
                "{}",
                r#"{"method":"turn/completed","params":{"threadId":"thread","turn":{"id":"turn","status":"completed"}}}"#
            );
        }
    }
}
