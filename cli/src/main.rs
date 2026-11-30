//! Standalone client: deliberately does not import the GUI crate or Tauri.
#[path = "../../src-tauri/src/ipc_client.rs"]
mod ipc_client;

use ipc_client::{ApiError, Request};
use serde_json::{json, Map, Value};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::ExitCode,
};

const HELP: &str = r#"LinkNest local socket CLI

Usage: linknest-cli [--socket PATH] COMMAND [OPTIONS]

  status                         Version, PID, endpoint, data location and revision
  socket path                    Print the resolved endpoint without connecting
  data get                       Read the whole document and its revision
  data export [FILE]              Read data; optionally create a JSON backup file
  data import FILE               Replace all data (FILE or - for stdin; CAS required)
  categories list|get ID|add JSON|update ID JSON|delete ID
  groups     list|get ID|add JSON|update ID JSON|delete ID
  websites   list|get ID|add JSON|update ID JSON|delete ID
  websites search QUERY          Search titles, URLs, descriptions, tags and parents
  websites open ID               Open through LinkNest and record the visit
  settings get|update JSON        Read or patch settings, including system preferences
  window show|hide|toggle         Control the running application window
  sync status|run|reconnect       Read/run sync or reconnect its configured backend
  sync enable true|false         Enable/disable preference synchronization
  sync navigation-enable BOOL    Enable/disable categories, groups and websites sync
  sync auto true|false           Enable/disable automatic synchronization
  request METHOD [JSON]          Send a protocol method with an optional params object

Options (can follow the command):
  --socket PATH                  Override LINKNEST_SOCKET and the default AF_UNIX path
  --expected-revision REVISION    Compare-and-swap; REQUIRED for import and every delete
  --cascade                      Explicitly delete a parent's groups/websites
  --category ID / --group ID      Filter list/search results by parent
  --favorite true|false          Filter favorite websites
  --query TEXT                   Search list results
  --offset N / --limit N         Page list/search results (nonnegative integers)
  --output FILE                  Create a raw JSON file for data export
  --help / --version             Show help / version (does not require the app)

JSON add/update arguments may be inline objects, @FILE, or - (stdin).
Successful commands write one JSON response to stdout. Errors write JSON to
stderr and return nonzero. Help is plain text. Existing export files are never
overwritten. The application must be running; the CLI never edits its data file.

Examples (POSIX shell / PowerShell 7 native argument passing):
  linknest-cli status
  linknest-cli categories add '{"name":"Work"}'
  linknest-cli groups add '{"categoryId":"CATEGORY_ID","name":"Daily"}'
  linknest-cli websites add '{"groupId":"GROUP_ID","title":"Example","url":"example.com"}'
  linknest-cli websites update WEBSITE_ID '{"favorite":true}' --expected-revision REVISION
  linknest-cli websites search "example" --group GROUP_ID --limit 20
  linknest-cli categories delete CATEGORY_ID --cascade --expected-revision REVISION
  linknest-cli data export backup.json
  linknest-cli data import backup.json --expected-revision REVISION
  linknest-cli settings update '{"theme":"dark","autoStart":true}'
  linknest-cli request websites.list '{"groupId":"GROUP_ID","offset":0,"limit":10}'
"#;

struct Arguments {
    words: Vec<String>,
    options: Map<String, Value>,
    socket: Option<PathBuf>,
    output: Option<PathBuf>,
}

fn error(message: impl Into<String>) -> String {
    message.into()
}

fn parse(args: Vec<String>) -> Result<Arguments, String> {
    let mut parsed = Arguments {
        words: Vec::new(),
        options: Map::new(),
        socket: None,
        output: None,
    };
    let mut args = args.into_iter();
    while let Some(argument) = args.next() {
        if argument == "--" {
            parsed.words.extend(args);
            break;
        }
        if !argument.starts_with("--") {
            parsed.words.push(argument);
            continue;
        }
        let (flag, inline) = argument
            .split_once('=')
            .map_or((argument.as_str(), None), |(key, value)| {
                (key, Some(value.to_owned()))
            });
        if flag == "--cascade" {
            if inline.is_some()
                || parsed
                    .options
                    .insert("cascade".into(), json!(true))
                    .is_some()
            {
                return Err(error(
                    "--cascade must be supplied at most once, without a value",
                ));
            }
            continue;
        }
        if ![
            "--socket",
            "--output",
            "--expected-revision",
            "--category",
            "--group",
            "--query",
            "--favorite",
            "--offset",
            "--limit",
        ]
        .contains(&flag)
        {
            return Err(format!("Unknown option: {flag}. See --help"));
        }
        let value = inline
            .or_else(|| args.next())
            .filter(|value| !value.is_empty())
            .ok_or_else(|| format!("{flag} requires a value"))?;
        match flag {
            "--socket" => {
                if parsed.socket.replace(PathBuf::from(value)).is_some() {
                    return Err(error("Duplicate --socket"));
                }
            }
            "--output" => {
                if parsed.output.replace(PathBuf::from(value)).is_some() {
                    return Err(error("Duplicate --output"));
                }
            }
            _ => {
                let (key, value) = match flag {
                    "--expected-revision" => ("expectedRevision", json!(value)),
                    "--category" => ("categoryId", json!(value)),
                    "--group" => ("groupId", json!(value)),
                    "--query" => ("query", json!(value)),
                    "--favorite" => ("favorite", json!(parse_bool(&value)?)),
                    "--offset" | "--limit" => (
                        &flag[2..],
                        json!(value
                            .parse::<u64>()
                            .map_err(|_| format!("{flag} requires a nonnegative integer"))?),
                    ),
                    _ => unreachable!(),
                };
                if parsed.options.insert(key.into(), value).is_some() {
                    return Err(format!("Duplicate option: {flag}"));
                }
            }
        }
    }
    Ok(parsed)
}

fn parse_bool(value: &str) -> Result<bool, String> {
    match value {
        "true" => Ok(true),
        "false" => Ok(false),
        _ => Err(error("Expected true or false")),
    }
}

fn read_json(source: &str, filename: bool) -> Result<Value, String> {
    let path = if filename {
        Some(source)
    } else {
        source.strip_prefix('@')
    };
    let mut bytes = Vec::new();
    if source == "-" {
        io::stdin()
            .take(ipc_client::MAX_FRAME_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|failure| failure.to_string())?;
    } else if let Some(path) = path {
        fs::File::open(path)
            .map_err(|failure| format!("Cannot open {path}: {failure}"))?
            .take(ipc_client::MAX_FRAME_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|failure| failure.to_string())?;
    } else {
        if source.len() > ipc_client::MAX_FRAME_BYTES {
            return Err(error("JSON exceeds the size limit"));
        }
        bytes.extend_from_slice(source.as_bytes());
    }
    if bytes.len() > ipc_client::MAX_FRAME_BYTES {
        return Err(error("JSON exceeds the size limit"));
    }
    serde_json::from_slice(&bytes).map_err(|failure| format!("Invalid JSON: {failure}"))
}

fn arity(words: &[String], expected: usize, usage: &str) -> Result<(), String> {
    if words.len() == expected {
        Ok(())
    } else {
        Err(format!("Usage: linknest-cli {usage}"))
    }
}

fn build(arguments: &mut Arguments) -> Result<Request, String> {
    let words = &arguments.words;
    let first = words
        .first()
        .ok_or_else(|| error("A command is required; see --help"))?
        .as_str();
    let second = words.get(1).map(String::as_str).unwrap_or("");
    let (method, mut params) = match first {
        "status" => {
            arity(words, 1, "status")?;
            ("status".into(), json!({}))
        }
        "request" => {
            if !(2..=3).contains(&words.len()) {
                return Err(error("Usage: linknest-cli request METHOD [JSON]"));
            }
            (
                words[1].clone(),
                if words.len() == 3 {
                    read_json(&words[2], false)?
                } else {
                    json!({})
                },
            )
        }
        "data" => match second {
            "get" => {
                arity(words, 2, "data get")?;
                ("data.get".into(), json!({}))
            }
            "export" => {
                if !(2..=3).contains(&words.len()) {
                    return Err(error("Usage: linknest-cli data export [FILE]"));
                }
                if words.len() == 3 && arguments.output.replace(PathBuf::from(&words[2])).is_some()
                {
                    return Err(error(
                        "Specify one export file, either positional or --output",
                    ));
                }
                ("data.export".into(), json!({}))
            }
            "import" => {
                arity(words, 3, "data import FILE --expected-revision REVISION")?;
                if !arguments.options.contains_key("expectedRevision") {
                    return Err(error("data import requires --expected-revision; read the current data/revision first"));
                }
                let mut data = read_json(&words[2], true)?;
                // Accept raw exports and the CLI's stdout envelope.
                if data.get("ok") == Some(&Value::Bool(true)) {
                    data = data
                        .get_mut("result")
                        .and_then(|result| result.get_mut("data"))
                        .ok_or_else(|| error("Invalid export response: expected result.data"))?
                        .take();
                } else if data.get("schemaVersion").is_none() && data.get("data").is_some() {
                    data = data["data"].take();
                }
                ("data.import".into(), json!({"data":data}))
            }
            _ => {
                return Err(error(
                    "Usage: linknest-cli data get|export [FILE]|import FILE",
                ))
            }
        },
        "categories" | "groups" | "websites" => {
            let params = match second {
                "list" => {
                    arity(words, 2, &format!("{first} list"))?;
                    json!({})
                }
                "get" | "delete" | "open" => {
                    if second == "open" && first != "websites" {
                        return Err(error("Only websites can be opened"));
                    }
                    arity(words, 3, &format!("{first} {second} ID"))?;
                    if second == "delete" && !arguments.options.contains_key("expectedRevision") {
                        return Err(error("Delete requires --expected-revision; read the current data/revision first"));
                    }
                    json!({"id":words[2]})
                }
                "add" => {
                    arity(words, 3, &format!("{first} add JSON"))?;
                    json!({"item":read_json(&words[2],false)?})
                }
                "update" => {
                    arity(words, 4, &format!("{first} update ID JSON"))?;
                    json!({"id":words[2],"changes":read_json(&words[3],false)?})
                }
                "search" if first == "websites" => {
                    arity(words, 3, "websites search QUERY")?;
                    json!({"query":words[2]})
                }
                _ => return Err(format!("Unknown {first} action: {second}; see --help")),
            };
            (format!("{first}.{second}"), params)
        }
        "settings" => match second {
            "get" => {
                arity(words, 2, "settings get")?;
                ("settings.get".into(), json!({}))
            }
            "update" => {
                arity(words, 3, "settings update JSON")?;
                (
                    "settings.update".into(),
                    json!({"changes":read_json(&words[2],false)?}),
                )
            }
            _ => return Err(error("Usage: linknest-cli settings get|update JSON")),
        },
        "window" if ["show", "hide", "toggle"].contains(&second) => {
            arity(words, 2, "window show|hide|toggle")?;
            (format!("window.{second}"), json!({}))
        }
        "sync" if ["status", "run", "reconnect"].contains(&second) => {
            arity(words, 2, "sync status|run|reconnect")?;
            (format!("sync.{second}"), json!({}))
        }
        "sync" if ["enable", "navigation-enable", "auto"].contains(&second) => {
            arity(words, 3, "sync enable|navigation-enable|auto true|false")?;
            (
                format!("sync.{second}"),
                json!({"enabled":parse_bool(&words[2])?}),
            )
        }
        _ => return Err(format!("Unknown command: {}; see --help", words.join(" "))),
    };
    if arguments.output.is_some() && method != "data.export" {
        return Err(error("--output is only valid with data export"));
    }
    let object = params
        .as_object_mut()
        .ok_or_else(|| error("Request params must be a JSON object"))?;
    for (key, value) in std::mem::take(&mut arguments.options) {
        if object.insert(key.clone(), value).is_some() {
            return Err(format!("Parameter {key} was supplied twice"));
        }
    }
    Ok(Request { method, params })
}

fn run(args: Vec<String>) -> Result<(Value, bool), String> {
    let mut arguments = parse(args)?;
    let socket = ipc_client::endpoint(arguments.socket.as_deref())?;
    if arguments.words == ["socket", "path"] {
        if !arguments.options.is_empty() || arguments.output.is_some() {
            return Err(error("socket path takes only --socket"));
        }
        return Ok((ipc_client::response(Ok(json!({"socket":socket}))), true));
    }
    let request = build(&mut arguments)?;
    let mut reply = ipc_client::call(&socket, &request)?;
    let success = reply["ok"] == true;
    if success {
        if let Some(path) = arguments.output {
            write_export(&path, &reply["result"]["data"])?;
            reply = ipc_client::response(Ok(
                json!({"revision":reply["result"]["revision"],"path":path}),
            ));
        }
    }
    Ok((reply, success))
}

fn write_export(path: &Path, data: &Value) -> Result<(), String> {
    if !data.is_object() {
        return Err(error("Server returned no exportable document"));
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|failure| format!("Cannot create export {}: {failure}", path.display()))?;
    let result = serde_json::to_writer_pretty(&mut file, data)
        .map_err(|failure| failure.to_string())
        .and_then(|_| file.write_all(b"\n").map_err(|failure| failure.to_string()))
        .and_then(|_| file.sync_all().map_err(|failure| failure.to_string()));
    if result.is_err() {
        drop(file);
        let _ = fs::remove_file(path);
    }
    result
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty()
        || args
            .iter()
            .any(|argument| argument == "--help" || argument == "-h")
    {
        print!("{HELP}");
        return ExitCode::SUCCESS;
    }
    if args.len() == 1 && (args[0] == "--version" || args[0] == "-V") {
        println!(
            "{}",
            json!({"version":env!("CARGO_PKG_VERSION"),"protocolVersion":ipc_client::PROTOCOL_VERSION})
        );
        return ExitCode::SUCCESS;
    }
    match run(args) {
        Ok((reply, true)) => {
            println!("{reply}");
            ExitCode::SUCCESS
        }
        Ok((reply, false)) => {
            eprintln!("{reply}");
            ExitCode::from(1)
        }
        Err(message) => {
            eprintln!(
                "{}",
                ipc_client::response(Err(ApiError::new("client_error", message)))
            );
            ExitCode::from(2)
        }
    }
}
