use mygent_kernel::{dispatch, kernel_version};
use serde_json::{Value, json};
fn call(v: Value) -> Value {
    serde_json::from_slice(&dispatch(&serde_json::to_vec(&v).unwrap())).unwrap()
}
#[test]
fn version_is_one() {
    assert_eq!(kernel_version(), 1);
}
#[test]
fn superpowers_skill() {
    let v = call(
        json!({"op":"skill","text":"---\nname: writing-plans\ndescription: >\n  Write plans\n  carefully\nallowed-tools: Bash\n---\n# План"}),
    );
    assert_eq!(v["ok"]["name"], "writing-plans");
    assert_eq!(v["ok"]["body"], "# План");
    assert!(v["ok"].get("grants").is_none());
}
#[test]
fn replay_is_ordered() {
    let events = vec![json!("додано"), json!("скасовано")];
    let a = call(json!({"op":"replay","events":events}));
    assert_eq!(a["ok"]["count"], 2);
    assert_ne!(
        a,
        call(json!({"op":"replay","events":["скасовано","додано"]}))
    );
}
