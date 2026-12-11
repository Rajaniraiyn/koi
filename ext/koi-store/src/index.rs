//! What the store derives from a message when it writes it: the text a search looks through, the tool bodies too large to
//! hold (kept whole in a side table, a preview left in the message), the prompts waiting on the user, and a reply's text.
//! Nothing here touches SQLite: it reads a payload and answers what to write.

use serde_json::{Map, Value};

/// A tool body past this many bytes (as JSON) is stored beside the message, and the message keeps a preview of it.
pub const BODY_THRESHOLD: usize = 32 * 1024;
/// The longest string a preview keeps whole, tried in turn until the whole preview fits `BODY_THRESHOLD`.
const PREVIEW_STRINGS: [usize; 3] = [8 * 1024, 1024, 128];
/// A search row is the text of one part; a part of tool output is cut at this many bytes (the body stays whole beside it).
const SEARCH_BYTES: usize = 16 * 1024 * 1024;

/// One part's searchable text.
pub struct PartText {
    pub part: u32,
    pub kind: String,
    pub text: String,
}

/// A tool body kept beside its message: its part's place and the JSON of the `output`.
pub struct Body {
    pub part: u32,
    pub json: String,
}

/// What reading a message payload found.
pub struct Analysis {
    pub role: String,
    pub texts: Vec<PartText>,
    /// Parts waiting on the user: an approval requested or a question pending.
    pub pending: u32,
    /// The payload to store: the message as it came, or with its large tool bodies replaced by previews.
    pub payload: String,
    /// Bodies to keep whole beside the message.
    pub bodies: Vec<Body>,
    /// Parts that already hold a preview (a message loaded from the store and saved again): their bodies are kept as they are.
    pub previewed: Vec<u32>,
}

impl Analysis {
    fn plain(payload: String) -> Self {
        Self { role: String::new(), texts: Vec::new(), pending: 0, payload, bodies: Vec::new(), previewed: Vec::new() }
    }
}

fn is_tool(kind: &str) -> bool {
    kind.starts_with("tool-") || kind == "dynamic-tool"
}

/// Every string a JSON value holds, one per line (keys are not text a person wrote).
fn strings(value: &Value, into: &mut String) {
    match value {
        Value::String(text) => {
            if !text.is_empty() {
                if !into.is_empty() {
                    into.push('\n');
                }
                into.push_str(text);
            }
        }
        Value::Array(items) => items.iter().for_each(|item| strings(item, into)),
        Value::Object(fields) => fields.values().for_each(|item| strings(item, into)),
        _ => {}
    }
}

/// A copy of `value` whose strings longer than `limit` keep their head and tail around a note of what is left out.
fn shorten(value: &Value, limit: usize) -> Value {
    match value {
        Value::String(text) if text.len() > limit => {
            let head = floor(text, limit * 3 / 4);
            let tail = ceil(text, text.len() - limit / 4);
            Value::String(format!("{}\n… {} bytes left out …\n{}", &text[..head], tail - head, &text[tail..]))
        }
        Value::Array(items) => Value::Array(items.iter().map(|item| shorten(item, limit)).collect()),
        Value::Object(fields) => Value::Object(fields.iter().map(|(key, item)| (key.clone(), shorten(item, limit))).collect::<Map<_, _>>()),
        other => other.clone(),
    }
}

fn floor(text: &str, mut at: usize) -> usize {
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

fn ceil(text: &str, mut at: usize) -> usize {
    while !text.is_char_boundary(at) {
        at += 1;
    }
    at
}

/// The preview of a tool's `output` of `bytes` (its JSON length): the same shape, with long strings shortened.
fn preview(output: &Value) -> Value {
    let mut preview = output.clone();
    for limit in PREVIEW_STRINGS {
        preview = shorten(output, limit);
        if preview.to_string().len() <= BODY_THRESHOLD {
            break;
        }
    }
    preview
}

/// Reads a message payload (JSON of a UI message). A payload that is not one is stored as it is and indexes nothing.
pub fn analyze(payload: String) -> Analysis {
    let Ok(Value::Object(mut message)) = serde_json::from_str::<Value>(&payload) else { return Analysis::plain(payload) };
    let role = message.get("role").and_then(Value::as_str).unwrap_or_default().to_owned();
    let mut found = Analysis::plain(String::new());
    found.role = role;
    let mut changed = false;
    if let Some(Value::Array(parts)) = message.get_mut("parts") {
        for (at, part) in parts.iter_mut().enumerate() {
            let place = at as u32;
            let Some(fields) = part.as_object_mut() else { continue };
            let kind = fields.get("type").and_then(Value::as_str).unwrap_or_default().to_owned();
            let mut text = String::new();
            match kind.as_str() {
                "text" | "reasoning" => {
                    if let Some(Value::String(own)) = fields.get("text") {
                        text.push_str(own);
                    }
                }
                "data-subagent" => {
                    if let Some(data) = fields.get("data") {
                        for key in ["description", "result"] {
                            if let Some(value) = data.get(key) {
                                strings(value, &mut text);
                            }
                        }
                    }
                }
                "data-question" => {
                    if fields.get("data").and_then(|data| data.get("status")).and_then(Value::as_str) == Some("pending") {
                        found.pending += 1;
                    }
                }
                _ if is_tool(&kind) => {
                    if fields.get("state").and_then(Value::as_str) == Some("approval-requested") {
                        found.pending += 1;
                    }
                    if kind == "dynamic-tool" {
                        if let Some(Value::String(name)) = fields.get("toolName") {
                            text.push_str(name);
                        }
                    }
                    for key in ["input", "output", "errorText"] {
                        if let Some(value) = fields.get(key) {
                            strings(value, &mut text);
                        }
                    }
                    let kept = fields.contains_key("body");
                    if kept {
                        found.previewed.push(place);
                    } else if let Some(output) = fields.get("output") {
                        let json = output.to_string();
                        if json.len() > BODY_THRESHOLD {
                            let size = json.len();
                            let shown = preview(output);
                            fields.insert("output".into(), shown);
                            fields.insert("body".into(), serde_json::json!({ "bytes": size }));
                            found.bodies.push(Body { part: place, json });
                            changed = true;
                        }
                    }
                }
                _ => {}
            }
            if !text.is_empty() {
                text.truncate(floor(&text, text.len().min(SEARCH_BYTES)));
                found.texts.push(PartText { part: place, kind, text });
            }
        }
    }
    found.payload = if changed { Value::Object(message).to_string() } else { payload };
    found
}

/// The first `limit` characters of `text` with whitespace runs made single spaces: a line to show in a list.
pub fn line(text: &str, limit: usize) -> String {
    let mut line = String::new();
    let mut length = 0;
    let mut gap = false;
    for char in text.chars() {
        if char.is_whitespace() {
            gap = !line.is_empty();
            continue;
        }
        if gap {
            line.push(' ');
            length += 1;
            gap = false;
        }
        if length >= limit {
            break;
        }
        line.push(char);
        length += 1;
    }
    line
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_tool_output_becomes_a_preview_of_its_shape_and_a_body() {
        let stdout = "line of output\n".repeat(10_000);
        let payload = serde_json::json!({
            "role": "assistant",
            "parts": [
                { "type": "text", "text": "Done." },
                { "type": "tool-bash", "toolCallId": "c", "state": "output-available", "input": { "command": "ls" }, "output": { "stdout": stdout, "stderr": "", "interrupted": false } },
            ],
        })
        .to_string();
        let analysis = analyze(payload.clone());
        assert!(analysis.payload.len() < BODY_THRESHOLD, "{}", analysis.payload.len());
        assert_eq!(analysis.bodies.len(), 1);
        assert_eq!(analysis.bodies[0].part, 1);
        let light: Value = serde_json::from_str(&analysis.payload).unwrap();
        let part = &light["parts"][1];
        assert_eq!(part["body"]["bytes"], analysis.bodies[0].json.len());
        assert_eq!(part["output"]["interrupted"], false);
        assert!(part["output"]["stdout"].as_str().unwrap().contains("bytes left out"));
        let body: Value = serde_json::from_str(&analysis.bodies[0].json).unwrap();
        assert_eq!(body["stdout"].as_str().unwrap().len(), stdout.len());
        // The text a search reads is the whole body, not the preview.
        assert!(analysis.texts.iter().any(|text| text.kind == "tool-bash" && text.text.len() > stdout.len()));
        // Saved again as it came back, the preview stands for its body.
        let again = analyze(analysis.payload.clone());
        assert!(again.bodies.is_empty());
        assert_eq!(again.previewed, vec![1]);
        assert_eq!(again.payload, analysis.payload);
    }

    #[test]
    fn small_messages_are_stored_as_they_are_and_pending_asks_are_counted() {
        let payload = r#"{"role":"assistant","parts":[{"type":"tool-bash","toolCallId":"c","state":"approval-requested","input":{"command":"rm"}},{"type":"data-question","data":{"status":"pending"}},{"type":"data-question","data":{"status":"answered"}}]}"#;
        let analysis = analyze(payload.to_owned());
        assert_eq!((analysis.payload.as_str(), analysis.pending, analysis.bodies.len()), (payload, 2, 0));
        assert_eq!(analysis.role, "assistant");
        assert_eq!(analysis.texts.iter().map(|text| (text.part, text.kind.as_str(), text.text.as_str())).collect::<Vec<_>>(), vec![(0, "tool-bash", "rm")]);
        assert_eq!(analyze("not json".into()).payload, "not json");
    }

    #[test]
    fn a_line_collapses_whitespace_and_stops_at_its_length() {
        assert_eq!(line("  one\n\n two   three  ", 100), "one two three");
        assert_eq!(line("abcdef", 3), "abc");
    }
}
