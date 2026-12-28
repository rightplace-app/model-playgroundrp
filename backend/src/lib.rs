//! Methods of @rightplace/model-playground: what an agent needs to set up and run a test, and the
//! page's "Save picture…". The page reads and writes the same rows (`page/lib/store.ts`).

use base64::{engine::general_purpose::STANDARD, Engine as _};
use rp_applet_guest::{now_ms, uuid_v4, Ctx, MethodError};
use serde_json::{json, Map, Value};

rp_applet_guest::methods! {
    listModels => list_models,
    listTests => list_tests,
    saveTest => save_test,
    deleteTest => delete_test,
    runTest => run_test,
    listAnswers => list_answers,
    savePicture => save_picture,
}

type R = Result<Value, MethodError>;

const TESTS: &str = "playground";
const RUNS: &str = "device";
const RUNS_KEPT: i64 = 20;
const TOO_OLD: &str = "Update RightPlace to run models here.";
const PIECE: usize = 512 * 1024;

/// `page/lib/store.ts` runs the same ones; `tests/schema.test.ts` compares them.
const TEST_MIGRATIONS: &[(&str, &str)] = &[
    ("001", "CREATE TABLE test (id TEXT PRIMARY KEY, title TEXT NOT NULL, system TEXT NOT NULL, message TEXT NOT NULL, temperature REAL NOT NULL, max_tokens INTEGER NOT NULL, models TEXT NOT NULL, created_at INTEGER NOT NULL)"),
    ("002", "ALTER TABLE test ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'"),
    ("003", "ALTER TABLE test ADD COLUMN picture TEXT NOT NULL DEFAULT '{}'"),
];
const RUN_MIGRATIONS: &[(&str, &str)] = &[
    ("001", "CREATE TABLE run (id TEXT PRIMARY KEY, test_id TEXT NOT NULL, model TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)"),
    ("002", "CREATE INDEX run_of_test ON run (test_id, model, at)"),
    ("003", "CREATE TABLE picture (run_id TEXT PRIMARY KEY, data TEXT NOT NULL)"),
];

fn migrate(ctx: &Ctx, database: &str) -> Result<(), MethodError> {
    let steps = if database == TESTS { TEST_MIGRATIONS } else { RUN_MIGRATIONS };
    let steps: Vec<Value> = steps.iter().map(|(id, sql)| json!({ "id": id, "sql": sql })).collect();
    ctx.op("resourceDb.migrate", json!({ "database": database, "migrations": steps }))?;
    Ok(())
}

fn query(ctx: &Ctx, database: &str, sql: &str, params: Value) -> Result<Vec<Value>, MethodError> {
    match ctx.op("resourceDb.query", json!({ "database": database, "sql": sql, "params": params }))? {
        Value::Array(rows) => Ok(rows),
        _ => Ok(Vec::new()),
    }
}

fn execute(ctx: &Ctx, database: &str, sql: &str, params: Value) -> Result<(), MethodError> {
    ctx.op("resourceDb.execute", json!({ "database": database, "sql": sql, "params": params }))?;
    Ok(())
}

fn text<'a>(params: &'a Value, name: &str) -> Result<&'a str, MethodError> {
    params[name].as_str().filter(|t| !t.is_empty()).ok_or_else(|| MethodError::invalid(format!("{name} is missing")))
}

fn stored(text: &Value) -> Value {
    text.as_str().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Value::Null)
}

/// A row as callers see it. `models` and `picture` are those of its kind.
fn test_of(row: &Value) -> Value {
    let drawn = row["kind"] == "picture";
    let mut picture = stored(&row["picture"]);
    let drawing = picture.as_object_mut().and_then(|p| p.remove("models")).unwrap_or(json!([]));
    let mut test = json!({
        "id": row["id"], "title": row["title"], "kind": if drawn { "picture" } else { "text" }, "message": row["message"],
        "models": if drawn { drawing } else { stored(&row["models"]) }, "createdAt": row["created_at"],
    });
    if drawn {
        test["picture"] = picture;
    } else {
        test["system"] = row["system"].clone();
        test["temperature"] = row["temperature"].clone();
        test["maxTokens"] = row["max_tokens"].clone();
    }
    test
}

fn row_of(ctx: &Ctx, id: &str) -> Result<Option<Value>, MethodError> {
    Ok(query(ctx, TESTS, "SELECT * FROM test WHERE id = ?", json!([id]))?.into_iter().next())
}

fn known(ctx: &Ctx, id: &str) -> Result<Value, MethodError> {
    row_of(ctx, id)?.ok_or_else(|| MethodError::coded("not_found", format!("There is no test {id}. listTests names them.")))
}

/// A RightPlace from before `models.*` refuses the operation itself.
fn models_op(ctx: &Ctx, name: &str, params: Value) -> R {
    ctx.op(name, params).map_err(|error| {
        if error.message.contains(name) {
            return MethodError::coded("update_needed", TOO_OLD);
        }
        // Core answers `code: sentence`.
        match error.message.split_once(": ") {
            Some((code, sentence)) if code.bytes().all(|b| b.is_ascii_lowercase() || b == b'_') => MethodError::coded(code, sentence),
            _ => error.into(),
        }
    })
}

fn list_models(ctx: &Ctx, _params: Value) -> R {
    models_op(ctx, "models.list", json!({}))
}

fn list_tests(ctx: &Ctx, params: Value) -> R {
    text(&params, "resourceId")?;
    migrate(ctx, TESTS)?;
    let rows = query(ctx, TESTS, "SELECT * FROM test ORDER BY created_at, id", json!([]))?;
    Ok(json!({ "tests": rows.iter().map(test_of).collect::<Vec<_>>() }))
}

/// Makes a test, or changes the fields given of the one named by `id`.
fn save_test(ctx: &Ctx, params: Value) -> R {
    text(&params, "resourceId")?;
    migrate(ctx, TESTS)?;
    let id = params["id"].as_str().map_or_else(uuid_v4, str::to_owned);
    let mut row = match params["id"].as_str() {
        Some(id) => known(ctx, id)?,
        None => json!({
            "title": "", "system": "", "message": "", "temperature": 0.7, "max_tokens": 1024, "models": "[]",
            "created_at": now_ms() as i64, "kind": "text", "picture": "{}",
        }),
    };
    for (given, column) in [("title", "title"), ("kind", "kind"), ("system", "system"), ("message", "message"), ("temperature", "temperature"), ("maxTokens", "max_tokens")] {
        if !params[given].is_null() {
            row[column] = params[given].clone();
        }
    }
    let mut picture = match stored(&row["picture"]) {
        Value::Object(picture) => picture,
        _ => Map::new(),
    };
    // A setting given as null goes back to what suits the model.
    picture.extend(params["picture"].as_object().cloned().unwrap_or_default());
    if params["models"].is_array() {
        if row["kind"] == "picture" {
            picture.insert("models".into(), params["models"].clone());
        } else {
            row["models"] = json!(params["models"].to_string());
        }
    }
    row["picture"] = json!(Value::Object(picture).to_string());
    execute(
        ctx,
        TESTS,
        "INSERT INTO test (id, title, system, message, temperature, max_tokens, models, created_at, kind, picture) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
         ON CONFLICT (id) DO UPDATE SET title = excluded.title, system = excluded.system, message = excluded.message, \
         temperature = excluded.temperature, max_tokens = excluded.max_tokens, models = excluded.models, kind = excluded.kind, picture = excluded.picture",
        json!([id, row["title"], row["system"], row["message"], row["temperature"], row["max_tokens"], row["models"], row["created_at"], row["kind"], row["picture"]]),
    )?;
    row["id"] = json!(id);
    Ok(test_of(&row))
}

fn delete_test(ctx: &Ctx, params: Value) -> R {
    text(&params, "resourceId")?;
    let id = text(&params, "testId")?;
    migrate(ctx, TESTS)?;
    migrate(ctx, RUNS)?;
    known(ctx, id)?;
    execute(ctx, TESTS, "DELETE FROM test WHERE id = ?", json!([id]))?;
    execute(ctx, RUNS, "DELETE FROM run WHERE test_id = ?", json!([id]))?;
    execute(ctx, RUNS, "DELETE FROM picture WHERE run_id NOT IN (SELECT id FROM run)", json!([]))?;
    Ok(json!({ "deleted": id }))
}

/// Asks the models one after another. Each answer is kept as soon as it is there, so a call that
/// runs out of time loses only the one it was waiting for.
fn run_test(ctx: &Ctx, params: Value) -> R {
    text(&params, "resourceId")?;
    let id = text(&params, "testId")?;
    migrate(ctx, TESTS)?;
    migrate(ctx, RUNS)?;
    let row = known(ctx, id)?;
    if row["kind"] == "picture" {
        return Err(MethodError::coded("picture_test", "Run a picture test in the Applet, or make one picture with `rprp models image`."));
    }
    if !row["message"].as_str().is_some_and(|m| !m.trim().is_empty()) {
        return Err(MethodError::coded("nothing_to_ask", "This test has no message yet."));
    }
    let wanted = if params["models"].is_array() { params["models"].clone() } else { stored(&row["models"]) };
    let wanted: Vec<&str> = wanted.as_array().map(|all| all.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    if wanted.is_empty() {
        return Err(MethodError::coded("no_models", "This test names no model. listModels says which ones are here."));
    }
    let mut answers = Vec::new();
    for model in wanted {
        let answer = ask(ctx, &row, model)?;
        execute(ctx, RUNS, "INSERT INTO run (id, test_id, model, at, body) VALUES (?, ?, ?, ?, ?)", json!([answer["id"], id, model, answer["at"], answer.to_string()]))?;
        execute(
            ctx,
            RUNS,
            "DELETE FROM run WHERE test_id = ? AND model = ? AND id NOT IN (SELECT id FROM run WHERE test_id = ? AND model = ? ORDER BY at DESC, id LIMIT ?)",
            json!([id, model, id, model, RUNS_KEPT]),
        )?;
        answers.push(answer);
    }
    Ok(json!({ "answers": answers }))
}

/// One answer as the page keeps it (`Run` in `page/lib/store.ts`). A refusal is an answer too;
/// only a RightPlace that cannot do this at all is an error.
fn ask(ctx: &Ctx, test: &Value, model: &str) -> R {
    let state = |list: &Value| list["models"].as_array().and_then(|all| all.iter().find(|m| m["id"] == model).cloned()).unwrap_or(Value::Null);
    let was_on = state(&models_op(ctx, "models.list", json!({}))?)["on"] == true;
    let mut asked = json!({
        "model": model, "messages": [{ "role": "user", "content": test["message"] }],
        "temperature": test["temperature"], "maxTokens": test["max_tokens"],
    });
    if test["system"].as_str().is_some_and(|s| !s.trim().is_empty()) {
        asked["system"] = test["system"].clone();
    }
    let done = models_op(ctx, "models.chat", asked);
    let mut run = json!({
        "id": uuid_v4(), "testId": test["id"], "model": model, "system": test["system"], "message": test["message"],
        "temperature": test["temperature"], "maxTokens": test["max_tokens"], "text": "", "ended": "refused", "error": null,
        "startMs": null, "firstMs": null, "answerMs": null, "tokens": null, "memoryBytes": null, "at": now_ms() as i64,
    });
    match done {
        Ok(answer) => {
            for (field, value) in [
                ("text", &answer["text"]), ("ended", &answer["ended"]), ("firstMs", &answer["firstMs"]), ("answerMs", &answer["answerMs"]),
                ("tokens", &answer["usage"]["outputTokens"]),
            ] {
                run[field] = value.clone();
            }
            if !was_on {
                run["startMs"] = answer["startMs"].clone();
            }
            if let Ok(list) = models_op(ctx, "models.list", json!({})) {
                run["memoryBytes"] = state(&list)["memoryBytes"].clone();
            }
        }
        Err(refusal) => run["error"] = json!(refusal.message),
    }
    Ok(run)
}

/// Newest first; of a picture only what was asked and how long it took.
fn list_answers(ctx: &Ctx, params: Value) -> R {
    text(&params, "resourceId")?;
    let id = text(&params, "testId")?;
    migrate(ctx, RUNS)?;
    let limit = params["limit"].as_i64().unwrap_or(20).clamp(1, 200);
    let rows = match params["model"].as_str() {
        Some(model) => query(ctx, RUNS, "SELECT body FROM run WHERE test_id = ? AND model = ? ORDER BY at DESC, id LIMIT ?", json!([id, model, limit]))?,
        None => query(ctx, RUNS, "SELECT body FROM run WHERE test_id = ? ORDER BY at DESC, id LIMIT ?", json!([id, limit]))?,
    };
    Ok(json!({ "answers": rows.iter().map(|row| stored(&row["body"])).collect::<Vec<_>>() }))
}

fn folder_of(path: &str) -> &str {
    match path.rfind(['/', '\\']) {
        // The root itself, of a drive too.
        Some(0) => &path[..1],
        Some(2) if path.as_bytes()[1] == b':' => &path[..3],
        Some(at) => &path[..at],
        None => "",
    }
}

/// Shows the system's Save dialog. `{ saved: false }` when it was closed.
fn save_picture(ctx: &Ctx, params: Value) -> R {
    let bytes = STANDARD.decode(text(&params, "data")?).map_err(|_| MethodError::invalid("data is not base64"))?;
    let name: String = text(&params, "name")?.chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { ' ' } else { c }).collect();
    let picked = ctx.op("localFs.saveFile", json!({ "defaultFileName": name, "filters": [{ "name": "PNG", "extensions": ["png"] }] }))?;
    if picked.is_null() {
        return Ok(json!({ "saved": false }));
    }
    let path = text(&picked, "path")?;
    let folder = folder_of(path);
    let opened = ctx.op("localFs.beginWrite", json!({ "leaseId": picked["leaseId"], "path": path, "basePath": folder, "overwrite": true }))?;
    let session = &opened["sessionId"];
    let written = bytes
        .chunks(PIECE)
        .try_for_each(|piece| ctx.op("localFs.appendBytes", json!({ "sessionId": session, "bytes": piece })).map(drop))
        .and_then(|()| ctx.op("localFs.commitWrite", json!({ "sessionId": session })));
    if let Err(error) = written {
        let _ = ctx.op("localFs.abortWrite", json!({ "sessionId": session }));
        return Err(error.into());
    }
    Ok(json!({ "saved": true, "name": picked["name"] }))
}

#[cfg(test)]
mod tests;
