//! The registered methods over two real databases, and models that answer at once.
use super::*;
use rp_applet_guest::testing::set_op_handler;
use rusqlite::{params_from_iter, types::Value as Sql, types::ValueRef, Connection};
use std::cell::RefCell;
use std::rc::Rc;

struct World {
    dbs: [Connection; 2],
    /// The RightPlace knows `models.*`.
    models: bool,
    asked: Vec<Value>,
    saved: Vec<u8>,
    save_to: Option<&'static str>,
}

fn sql(db: &Connection, op: &str, p: &Value) -> rusqlite::Result<Value> {
    if op == "resourceDb.migrate" {
        db.execute_batch("CREATE TABLE IF NOT EXISTS done (id TEXT PRIMARY KEY)")?;
        for step in p["migrations"].as_array().unwrap() {
            if db.execute("INSERT OR IGNORE INTO done VALUES (?)", [step["id"].as_str().unwrap()])? == 1 {
                db.execute_batch(step["sql"].as_str().unwrap())?;
            }
        }
        return Ok(Value::Null);
    }
    let params: Vec<Sql> = p["params"].as_array().unwrap().iter().map(|v| match v {
        Value::Null => Sql::Null,
        Value::String(t) => Sql::Text(t.clone()),
        Value::Number(n) => n.as_i64().map_or_else(|| Sql::Real(n.as_f64().unwrap()), Sql::Integer),
        other => panic!("not a scalar: {other}"),
    }).collect();
    let mut statement = db.prepare(p["sql"].as_str().unwrap())?;
    if op == "resourceDb.execute" {
        return statement.execute(params_from_iter(params)).map(|n| json!({ "changes": n }));
    }
    let names: Vec<String> = statement.column_names().into_iter().map(str::to_owned).collect();
    let rows = statement.query_map(params_from_iter(params), |row| {
        names.iter().enumerate().map(|(i, name)| Ok((name.clone(), match row.get_ref(i)? {
            ValueRef::Null => Value::Null,
            ValueRef::Integer(n) => json!(n),
            ValueRef::Real(n) => json!(n),
            ValueRef::Text(t) => json!(std::str::from_utf8(t).unwrap()),
            ValueRef::Blob(_) => panic!("no blobs here"),
        }))).collect::<rusqlite::Result<Map<String, Value>>>().map(Value::Object)
    })?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map(Value::Array)
}

fn world() -> Rc<RefCell<World>> {
    let open = || Connection::open_in_memory().unwrap();
    let world = Rc::new(RefCell::new(World { dbs: [open(), open()], models: true, asked: vec![], saved: vec![], save_to: None }));
    let shared = world.clone();
    set_op_handler(move |op, p| {
        let mut w = shared.borrow_mut();
        let failed = |message: String| ("failed".to_owned(), message);
        if op.starts_with("resourceDb.") {
            return sql(&w.dbs[usize::from(p["database"] == "device")], op, p).map_err(|e| failed(e.to_string()));
        }
        if op.starts_with("models.") && !w.models {
            return Err(failed(format!("operation {op} is not available to portable methods")));
        }
        match op {
            "models.list" => Ok(json!({ "models": [{ "id": "acme/on", "on": true, "memoryBytes": 5 }, { "id": "acme/off", "on": false, "memoryBytes": null }] })),
            "models.chat" => {
                w.asked.push(p.clone());
                if p["model"] == "acme/big" {
                    return Err(failed("not_enough_memory_now: This model needs 10.8 GB of free memory.".into()));
                }
                Ok(json!({ "text": "Good day", "ended": "complete", "usage": { "outputTokens": 2 }, "startMs": 900, "firstMs": 40, "answerMs": 100 }))
            }
            "localFs.saveFile" => Ok(w.save_to.map_or(Value::Null, |path| json!({ "leaseId": "l", "path": path, "name": p["defaultFileName"] }))),
            "localFs.beginWrite" => {
                assert_eq!(p["basePath"], "/Users/acme");
                Ok(json!({ "sessionId": "s" }))
            }
            "localFs.appendBytes" => {
                w.saved.extend(p["bytes"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8));
                Ok(Value::Null)
            }
            "localFs.commitWrite" => Ok(Value::Null),
            other => panic!("unexpected {other}"),
        }
    });
    world
}

fn with(mut params: Value) -> Value {
    params["resourceId"] = json!("r");
    params
}

#[test]
fn a_test_is_made_changed_and_deleted() {
    let _world = world();
    let ctx = Ctx::default();
    let made = save_test(&ctx, with(json!({ "title": "Greet", "message": "Hello", "models": ["acme/on"] }))).unwrap();
    assert_eq!(made["kind"], "text");
    assert_eq!((&made["temperature"], &made["maxTokens"]), (&json!(0.7), &json!(1024)));
    let id = &made["id"];
    let changed = save_test(&ctx, with(json!({ "id": id, "temperature": 0 }))).unwrap();
    assert_eq!((&changed["title"], &changed["models"], &changed["temperature"]), (&json!("Greet"), &json!(["acme/on"]), &json!(0)));
    // Changing the kind keeps the text's own models.
    let drawn = save_test(&ctx, with(json!({ "id": id, "kind": "picture", "models": ["acme/draw"], "picture": { "steps": 20, "seed": null } }))).unwrap();
    assert_eq!(drawn["picture"], json!({ "steps": 20, "seed": null }));
    assert_eq!(drawn["models"], json!(["acme/draw"]));
    let back = save_test(&ctx, with(json!({ "id": id, "kind": "text" }))).unwrap();
    assert_eq!(back["models"], json!(["acme/on"]));
    assert_eq!(list_tests(&ctx, with(json!({}))).unwrap()["tests"].as_array().unwrap().len(), 1);
    delete_test(&ctx, with(json!({ "testId": id }))).unwrap();
    assert_eq!(list_tests(&ctx, with(json!({}))).unwrap()["tests"], json!([]));
    assert_eq!(delete_test(&ctx, with(json!({ "testId": id }))).unwrap_err().code.as_deref(), Some("not_found"));
}

#[test]
fn a_run_keeps_every_answer_and_every_refusal() {
    let world = world();
    let ctx = Ctx::default();
    let test = save_test(&ctx, with(json!({ "message": "Hello", "system": " ", "models": ["acme/on", "acme/off", "acme/big"] }))).unwrap();
    let ran = run_test(&ctx, with(json!({ "testId": test["id"] }))).unwrap();
    let short: Vec<_> = ran["answers"].as_array().unwrap().iter().map(|a| (a["ended"].clone(), a["startMs"].clone(), a["memoryBytes"].clone(), a["error"].clone())).collect();
    assert_eq!(short, [
        // It was on, so nothing was started.
        (json!("complete"), Value::Null, json!(5), Value::Null),
        (json!("complete"), json!(900), Value::Null, Value::Null),
        (json!("refused"), Value::Null, Value::Null, json!("This model needs 10.8 GB of free memory.")),
    ]);
    assert_eq!(world.borrow().asked[0], json!({ "model": "acme/on", "messages": [{ "role": "user", "content": "Hello" }], "temperature": 0.7, "maxTokens": 1024 }));
    assert_eq!(list_answers(&ctx, with(json!({ "testId": test["id"] }))).unwrap()["answers"].as_array().unwrap().len(), 3);
    assert_eq!(list_answers(&ctx, with(json!({ "testId": test["id"], "model": "acme/on" }))).unwrap()["answers"][0], ran["answers"][0]);
    for _ in 0..RUNS_KEPT {
        run_test(&ctx, with(json!({ "testId": test["id"], "models": ["acme/on"] }))).unwrap();
    }
    assert_eq!(list_answers(&ctx, with(json!({ "testId": test["id"], "model": "acme/on", "limit": 200 }))).unwrap()["answers"].as_array().unwrap().len(), RUNS_KEPT as usize);
}

#[test]
fn what_cannot_be_run_says_why_and_keeps_nothing() {
    let world = world();
    let ctx = Ctx::default();
    let code = |params: Value| run_test(&ctx, with(params)).unwrap_err().code.unwrap();
    assert_eq!(code(json!({ "testId": "x" })), "not_found");
    let id = save_test(&ctx, with(json!({}))).unwrap()["id"].clone();
    assert_eq!(code(json!({ "testId": id })), "nothing_to_ask");
    save_test(&ctx, with(json!({ "id": id, "message": "Hello" }))).unwrap();
    assert_eq!(code(json!({ "testId": id })), "no_models");
    world.borrow_mut().models = false;
    assert_eq!(code(json!({ "testId": id, "models": ["acme/on"] })), "update_needed");
    assert_eq!(list_models(&ctx, json!({})).unwrap_err().message, TOO_OLD);
    save_test(&ctx, with(json!({ "id": id, "kind": "picture" }))).unwrap();
    assert_eq!(code(json!({ "testId": id })), "picture_test");
    assert_eq!(list_answers(&ctx, with(json!({ "testId": id }))).unwrap()["answers"], json!([]));
}

#[test]
fn a_picture_goes_where_the_person_says() {
    let world = world();
    let ctx = Ctx::default();
    let bytes: Vec<u8> = (0..PIECE + 7).map(|i| (i % 251) as u8).collect();
    let picture = json!({ "data": STANDARD.encode(&bytes), "name": "A red/apple.png" });
    assert_eq!(save_picture(&ctx, picture.clone()).unwrap(), json!({ "saved": false }));
    world.borrow_mut().save_to = Some("/Users/acme/apple.png");
    assert_eq!(save_picture(&ctx, picture).unwrap(), json!({ "saved": true, "name": "A red apple.png" }));
    assert_eq!(world.borrow().saved, bytes);
    assert_eq!([folder_of("/a.png"), folder_of(r"C:\a.png"), folder_of(r"C:\b\a.png")], ["/", r"C:\", r"C:\b"]);
}
