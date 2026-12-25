//! In-process text tools. Only the two bundled interpreters may call the
//! emulator shims. Uploaded Wasm receives either one memory or text pipes.
use std::sync::OnceLock;
use wasmi::{
    Caller, Config, Engine, Error, Extern, ExternType, Instance, Linker, Memory, MemoryType,
    Module, Nullable, Store, StoreLimits, StoreLimitsBuilder, Val,
};
const LIMIT: usize = 65536;
type Res<T> = Result<T, Error>;
fn err(s: &str) -> Error {
    Error::new(s.to_owned())
}
struct Host {
    limits: StoreLimits,
    input: Vec<u8>,
    pos: usize,
    output: Vec<u8>,
    stderr: usize,
    closed: [bool; 3],
    depth: u8,
}
fn word(memory: Memory, store: impl wasmi::AsContext, at: usize) -> Res<usize> {
    let mut buf = [0; 4];
    memory.read(store, at, &mut buf)?;
    Ok(u32::from_le_bytes(buf) as usize)
}
fn ret(out: &mut [Val], n: i32) -> Res<()> {
    if let Some(v) = out.first_mut() {
        *v = Val::I32(n)
    }
    Ok(())
}
fn import(
    mut c: Caller<Host>,
    name: &str,
    args: &[Val],
    out: &mut [Val],
    trusted: bool,
) -> Res<()> {
    let arg = |i: usize| {
        args.get(i)
            .and_then(Val::i32)
            .map(|x| x as u32 as usize)
            .ok_or_else(|| err("Invalid argument"))
    };
    let m = c
        .get_export("memory")
        .and_then(Extern::into_memory)
        .ok_or_else(|| err("Missing memory"))?;
    match name {
        "fd_write" | "fd_read" => {
            let read = name == "fd_read";
            let (fd, ptr, n, at) = (arg(0)?, arg(1)?, arg(2)?, arg(3)?);
            if fd >= 3 || read != (fd == 0) || c.data().closed[fd] || trusted && fd != 1 {
                return ret(out, 8);
            }
            if n > 1024 {
                return Err(err("Too many buffers"));
            }
            let mut size = 0usize;
            for i in 0..n {
                let p = word(m, &c, ptr + i * 8)?;
                let len = word(m, &c, ptr + i * 8 + 4)?;
                if read {
                    let start = c.data().pos;
                    let amount = len.min(c.data().input.len() - start);
                    let bytes = c.data().input[start..start + amount].to_vec();
                    m.write(&mut c, p, &bytes)?;
                    c.data_mut().pos += amount;
                    size += amount;
                    if amount < len {
                        break;
                    }
                } else {
                    if len > LIMIT - c.data().output.len() - c.data().stderr {
                        return Err(err("Output exceeds 64 KiB"));
                    }
                    if fd == 1 {
                        let mut bytes = vec![0; len];
                        m.read(&c, p, &mut bytes)?;
                        c.data_mut().output.extend(bytes);
                    } else {
                        c.data_mut().stderr += len
                    }
                    size += len;
                }
            }
            m.write(&mut c, at, &(size as u32).to_le_bytes())?;
            return ret(out, 0);
        }
        "fd_close" if !trusted => {
            let fd = arg(0)?;
            if fd >= 3 || c.data().closed[fd] {
                return ret(out, 8);
            }
            c.data_mut().closed[fd] = true;
            return ret(out, 0);
        }
        "fd_seek" if !trusted => return ret(out, 70),
        "fd_fdstat_get" if !trusted => {
            let fd = arg(0)?;
            if fd >= 3 || c.data().closed[fd] {
                return ret(out, 8);
            }
            let mut buf = [0; 24];
            buf[0] = 2;
            buf[8] = if fd == 0 { 2 } else { 64 };
            m.write(&mut c, arg(1)?, &buf)?;
            return ret(out, 0);
        }
        "proc_exit" if !trusted => return Err(Error::i32_exit(arg(0)? as i32)),
        _ if !trusted => return Err(err("No host access")),
        "host_interrupt" | "host_get_timezone_offset" | "mp_js_ticks_ms" | "mp_js_time_ms" => {
            return ret(out, 0);
        }
        "clock_time_get" => {
            m.write(&mut c, arg(2)?, &[0; 8])?;
            return ret(out, 0);
        }
        "random_get" | "mp_js_random_u32" => {
            let mut bytes = vec![
                0;
                if name == "random_get" {
                    arg(1)?.min(LIMIT)
                } else {
                    4
                }
            ];
            getrandom::fill(&mut bytes).map_err(|_| err("Random source unavailable"))?;
            if name == "random_get" {
                if bytes.len() != arg(1)? {
                    return ret(out, 28);
                }
                m.write(&mut c, arg(0)?, &bytes)?;
                return ret(out, 0);
            }
            return ret(out, i32::from_le_bytes(bytes.try_into().unwrap()));
        }
        n if n.starts_with("__syscall_") => return ret(out, -2),
        "_emscripten_throw_longjmp" => return Err(Error::i32_exit(-1)),
        n if n.starts_with("invoke_") => {
            // Emscripten's indirect calls use the guest's own function table.
            // Restore the guest stack only on the bundled port's longjmp signal.
            let export = |name: &str| {
                c.get_export(name)
                    .and_then(Extern::into_func)
                    .ok_or_else(|| err("Missing guest helper"))
            };
            let get = export("emscripten_stack_get_current")?.typed::<(), i32>(&c)?;
            let restore = export("_emscripten_stack_restore")?.typed::<i32, ()>(&c)?;
            let set = export("setThrew")?.typed::<(i32, i32), ()>(&c)?;
            let sp = get.call(&mut c, ())?;
            if c.data().depth >= 32 {
                return Err(err("Too many nested calls"));
            }
            let table = c
                .get_export("__indirect_function_table")
                .and_then(Extern::into_table)
                .ok_or_else(|| err("Missing table"))?;
            let f = table
                .get(&c, arg(0)? as u64)
                .ok_or_else(|| err("Missing callee"))?;
            let Some(Nullable::Val(f)) = f.as_func() else {
                return Err(err("Invalid call"));
            };
            c.data_mut().depth += 1;
            let result = f.call(&mut c, &args[1..], out);
            c.data_mut().depth -= 1;
            if result
                .as_ref()
                .is_err_and(|e| e.i32_exit_status() == Some(-1))
            {
                restore.call(&mut c, sp)?;
                set.call(&mut c, (1, 0))?;
                return ret(out, 0);
            }
            return result;
        }
        _ => {}
    }
    Err(err(&format!("Unavailable runtime import {name}")))
}
struct Vm {
    store: Store<Host>,
    instance: Instance,
    memory: Memory,
}
impl Vm {
    fn call(&mut self, name: &str, args: &[i32]) -> Res<i32> {
        let f = self
            .instance
            .get_func(&self.store, name)
            .ok_or_else(|| err("Missing entry point"))?;
        let ty = f.ty(&self.store);
        let mut result: Vec<_> = ty
            .results()
            .iter()
            .copied()
            .map(Val::default_for_ty)
            .collect();
        let params: Vec<_> = args.iter().copied().map(Val::I32).collect();
        f.call(&mut self.store, &params, &mut result)?;
        Ok(result.first().and_then(Val::i32).unwrap_or_default())
    }
    fn put(&mut self, alloc: &str, s: &str) -> Res<i32> {
        let ptr = self.call(alloc, &[s.len() as i32 + 1])?;
        if ptr <= 0 {
            return Err(err("Out of memory"));
        }
        self.memory
            .write(&mut self.store, ptr as usize, s.as_bytes())?;
        self.memory
            .write(&mut self.store, ptr as usize + s.len(), &[0])?;
        Ok(ptr)
    }
    fn string(&self, at: i32, len: usize) -> Res<String> {
        if len > LIMIT {
            return Err(err("Output exceeds 64 KiB"));
        }
        let mut bytes = vec![0; len];
        self.memory.read(&self.store, at as usize, &mut bytes)?;
        String::from_utf8(bytes).map_err(|_| err("Invalid UTF-8 output"))
    }
    fn py_exec(&mut self, code: &str) -> Res<()> {
        let ptr = self.put("malloc", code)?;
        let out = self.call("malloc", &[12])?;
        self.call("mp_js_do_exec", &[ptr, code.len() as i32, out])?;
        if word(self.memory, &self.store, out as usize)? != 1 {
            return Err(err("Invalid Python or unsupported operation"));
        }
        Ok(())
    }
    fn python(&mut self, src: &str, input: &str, validate: bool) -> Res<String> {
        self.call("__wasm_call_ctors", &[])?;
        self.call("mp_js_init", &[2048, 2 * 1024 * 1024])?;
        self.call("proxy_c_init", &[])?;
        let imports: std::collections::HashSet<_> = src
            .lines()
            .filter_map(|line| {
                if !line.starts_with("from ")
                    && !line.starts_with("import ")
                    && !line.starts_with("from\t")
                    && !line.starts_with("import\t")
                {
                    return None;
                }
                line.split_ascii_whitespace().nth(1)
            })
            .collect();
        let claude = imports.contains("claude_agent_sdk");
        let mut setup = String::new();
        let mut smol = false;
        let mut agent = false;
        let mut functions = false;
        for line in adapter("pythonBindings").trim().lines() {
            let mut fields = line.split_ascii_whitespace();
            let path = fields.next().unwrap();
            if !imports.contains(path) {
                continue;
            }
            let name = fields.next().unwrap();
            let function = fields.next().unwrap();
            if matches!(function, "_mg_openai" | "_MgToolContext") && !src.contains("FunctionTool")
            {
                continue;
            }
            agent |= matches!(function, "_mg_adk_agent" | "_MgPydantic");
            functions |= matches!(function, "_MgStructured" | "_mg_autogen");
            smol |= function == "_MgTool";
            setup.push_str(&format!("_mg_install(\"{path}\",\"{name}\",{function})\n"));
        }
        let hermes = hermes_tool(src);
        let haystack = setup.contains("_mg_hay_");
        let openai = setup.contains("_mg_openai");
        let fast = setup.contains("(\"fastmcp");
        let decorated = claude || !setup.is_empty() || hermes;
        let code = if decorated {
            let mut code = adapter("pythonAdapter").to_owned();
            if agent {
                code.push_str(adapter("pythonAgentAdapter"))
            }
            if claude {
                code.push_str(adapter("claudeAdapter"))
            }
            if functions {
                code.push_str(adapter("pythonFunctionAdapter"))
            }
            if hermes || haystack || openai {
                code.push_str(adapter("schemaToolAdapter"))
            }
            if openai {
                code.push_str(adapter("openaiFunctionAdapter"))
            }
            if fast {
                code.push_str(adapter("fastMcpAdapter"))
            }
            if hermes {
                code.push_str(adapter("hermesAdapter"))
            }
            if haystack {
                code.push_str(adapter("haystackAdapter"))
            }
            if !setup.is_empty() {
                code.push_str(adapter("pythonModules"));
                code.push_str(&setup)
            }
            code.push_str("\n__name__='mygent_tool'\n");
            code.push_str(src);
            if fast {
                code.push_str("\n_mg_discover()\n")
            }
            if hermes {
                code.push_str("\nregister(_MgHermes())\n")
            }
            if smol {
                code.push_str(adapter("smolClassAdapter"))
            }
            code
        } else {
            src.to_owned()
        };
        let src = &code;
        if validate {
            self.py_exec(&format!(
                "compile({},'plugin.py','exec')",
                serde_json::json!(src)
            ))?;
            return Ok("MicroPython".into());
        }
        self.py_exec(src)?;
        self.call("fflush", &[0])?;
        self.store.data_mut().output.clear();
        let entry = if decorated {
            "_mg_invoke"
        } else {
            "globals().get('transform') or globals().get('run') or globals().get('main')"
        };
        self.py_exec(&format!(
            "fn={entry}\nresult=fn({})\nif not isinstance(result,str): raise TypeError()",
            serde_json::json!(input)
        ))?;
        // Keep SDK tools' diagnostic prints separate from the return value.
        self.call("fflush", &[0])?;
        self.store.data_mut().output.clear();
        self.py_exec("print(result,end='')")?;
        self.call("fflush", &[0])?;
        self.output()
    }
    fn output(&mut self) -> Res<String> {
        String::from_utf8(std::mem::take(&mut self.store.data_mut().output))
            .map_err(|_| err("Output is not UTF-8"))
    }

    fn js(&mut self, src: &str, input: &str, validate: bool) -> Res<String> {
        let pi = src
            .split("pi.registerTool")
            .skip(1)
            .any(|tail| tail.trim_start().starts_with('('));
        let mut code = adapter("toolAdapter").to_owned();
        if pi || src.contains("typebox") || src.contains("/pi-ai") {
            code.push_str(adapter("piAdapter"));
        }
        let mut exports = String::new();
        let mut opencode = false;
        let mut langchain = false;
        let mut vercel = false;
        let mut factories = Vec::new();
        let mut adk = false;
        let mut interface = false;
        // The two relative bindings in Kilo's source example are SDK aliases,
        // never paths to load in the host.
        let relative = src.lines().take(2).map(str::trim).eq([
            r#"import { Plugin } from "./index.js""#,
            r#"import { tool } from "./tool.js""#,
        ]);
        for (index, line) in src.lines().enumerate() {
            let fixed;
            let line = if pi && line.contains("StringEnum([") {
                fixed = line
                    .replace("] as const)", "])")
                    .replace("] as const,", "],");
                fixed.as_str()
            } else {
                line
            };
            let normalized = line.trim_start();
            if normalized.starts_with("import") {
                let key = line.replace([' ', '\t', ';', '"', '\''], "");
                if relative && index < 2
                    || matches!(
                        key.split_once("from"),
                        Some((
                            "importtype{Plugin}"
                                | "import{Plugin}"
                                | "import{typePlugin}"
                                | "import{typePlugin,tool}"
                                | "import{Plugin,tool}"
                                | "import{tool,Plugin}"
                                | "import{tool,typePlugin}"
                                | "import{tool}",
                            "@opencode-ai/plugin" | "@kilocode/plugin"
                        )) | Some((
                            "import{tool}",
                            "@opencode-ai/plugin/tool" | "@kilocode/plugin/tool"
                        ))
                    )
                {
                    if !opencode {
                        code.push_str(adapter("codeToolAdapter"));
                        opencode = true;
                    }
                    continue;
                }
                match key.as_str() {
                    "import{DynamicTool}from@langchain/core/tools"
                    | "import{DynamicStructuredTool}from@langchain/core/tools"
                    | "import{DynamicTool,DynamicStructuredTool}from@langchain/core/tools"
                    | "import{DynamicStructuredTool,DynamicTool}from@langchain/core/tools" => {
                        if !langchain {
                            code.push_str(adapter("langchainAdapter"));
                            langchain = true;
                        }
                        continue;
                    }
                    "import{tool}from@langchain/core/tools" | "import{tool}fromlangchain" => {
                        continue;
                    }
                    "import{tool}fromai"
                    | "import{jsonSchema}fromai"
                    | "import{tool,jsonSchema}fromai"
                    | "import{jsonSchema,tool}fromai" => {
                        if !vercel {
                            code.push_str(adapter("vercelAdapter"));
                            vercel = true;
                        }
                        continue;
                    }
                    "import{tool}from@anthropic-ai/claude-agent-sdk"
                    | "import{tool,createSdkMcpServer}from@anthropic-ai/claude-agent-sdk"
                    | "import{createSdkMcpServer,tool}from@anthropic-ai/claude-agent-sdk" => {
                        code.push_str(&format!(
                            "const __mgClaudeServerRequired={};",
                            key.contains("createSdkMcpServer")
                        ));
                        code.push_str(adapter("claudeJsAdapter"));
                        continue;
                    }
                    "import{FunctionTool}from@google/adk"
                    | "import{FunctionTool,LlmAgent}from@google/adk"
                    | "import{LlmAgent,FunctionTool}from@google/adk"
                    | "import{FunctionTool,Agent}from@google/adk"
                    | "import{Agent,FunctionTool}from@google/adk" => {
                        code.push_str(adapter("sdkAdapter"));
                        code.push_str(adapter("adkAdapter"));
                        adk = true;
                        continue;
                    }
                    "import{createTool}from@mastra/core/tools" => {
                        code.push_str(adapter("sdkAdapter"));
                        code.push_str("const createTool=__mgSdkTool;\n");
                        continue;
                    }
                    _ if matches!(
                        key.split_once("from"),
                        Some((
                            "import{Agent,tool}" | "import{tool,Agent}" | "import{tool}",
                            "@openai/agents" | "@openai/agents-core"
                        ))
                    ) =>
                    {
                        code.push_str(adapter("sdkAdapter"));
                        code.push_str("tool=__mgSdkTool;const Agent=__mgAgent;\n");
                        continue;
                    }
                    _ if matches!(
                        key.split_once("from"),
                        Some((
                            "import{z}" | "importz" | "import*asz",
                            "zod" | "zod/v3" | "zod/v4"
                        ))
                    ) =>
                    {
                        code.push_str("const z=__mgTool.schema;\n");
                        continue;
                    }
                    "import{McpServer}from@modelcontextprotocol/sdk/server/mcp.js" => {
                        code.push_str(adapter("mcpAdapter"));
                        code.push_str("const McpServer=__mgMcpServer;\n");
                        continue;
                    }
                    _ if pi
                        && matches!(
                            key.split_once("from"),
                            Some((
                                "import{StringEnum}"
                                    | "import{StringEnum,Type}"
                                    | "import{Type,StringEnum}",
                                "@earendil-works/pi-ai" | "@mariozechner/pi-ai"
                            ))
                        ) =>
                    {
                        if key.contains("Type") {
                            code.push_str("const Type=__mgType;\n");
                        }
                        continue;
                    }
                    "import{Type}from@earendil-works/pi-ai"
                    | "import{Type}from@mariozechner/pi-ai"
                    | "import{Type}from@sinclair/typebox"
                    | "import{Type}fromtypebox" => {
                        code.push_str("const Type=__mgType;\n");
                        continue;
                    }
                    _ => {
                        if let Some((
                            binding,
                            "@earendil-works/pi-coding-agent" | "@mariozechner/pi-coding-agent",
                        )) = key.split_once("from")
                        {
                            match binding {
                                "import{defineTool}" | "import{defineTool,typeExtensionAPI}" => {
                                    code.push_str("const defineTool=value=>value;\n");
                                    continue;
                                }
                                "importtype{ExtensionAPI}" | "import{typeExtensionAPI}" => continue,
                                _ => (),
                            }
                        }
                    }
                }
            }
            if adk {
                let word = |v: &str| {
                    !v.is_empty() && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                };
                let line = line.trim();
                if line
                    .strip_prefix("interface ")
                    .and_then(|v| v.strip_suffix(" {"))
                    .is_some_and(word)
                {
                    interface = true;
                    continue;
                }
                if interface {
                    if line == "}" {
                        interface = false;
                    } else if !line
                        .strip_suffix(';')
                        .and_then(|s| s.split_once(':'))
                        .is_some_and(|(name, ty)| {
                            word(name.trim_end_matches('?'))
                                && ty
                                    .bytes()
                                    .all(|b| b.is_ascii_alphanumeric() || b" _-|\"'".contains(&b))
                        })
                    {
                        return Err(err("Unsupported ADK interface"));
                    }
                    continue;
                }
                if let Some((name, params)) = line
                    .strip_prefix("async function ")
                    .and_then(|s| s.split_once("({"))
                    && word(name)
                    && let Some((arg, ty)) = params.split_once("}: {")
                    && word(arg)
                    && let Some((field, ty)) = ty.split_once(": ")
                    && field == arg
                    && let Some((scalar, result)) = ty.split_once("}): Promise<")
                    && matches!(scalar, "string" | "number" | "boolean")
                    && result.strip_suffix("> {").is_some_and(word)
                {
                    code.push_str(&format!("async function {name}({{{arg}}}) {{\n"));
                    continue;
                }
            }
            if let Some(body) = normalized.strip_prefix("export default ") {
                code.push_str("module.exports = ");
                if opencode && body.starts_with("async") {
                    factories.push("module.exports".to_owned());
                }
                if pi {
                    code.push_str(
                        &body
                            .replace("pi: ExtensionAPI", "pi")
                            .replace("pi:ExtensionAPI", "pi"),
                    );
                } else {
                    code.push_str(body)
                }
            } else if let Some(body) = normalized.strip_prefix("export ") {
                if let Some((name, rhs)) =
                    body.strip_prefix("const ").and_then(|v| v.split_once('='))
                {
                    let name = name.trim();
                    if opencode
                        && let Some((id, ty)) = name.split_once(':')
                        && ty.trim() == "Plugin"
                        && !id.trim().is_empty()
                        && id
                            .trim()
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$'))
                    {
                        factories.push(id.trim().to_owned());
                        code.push_str(&format!("const {id}={rhs}\n"));
                        continue;
                    }
                    if !name.is_empty()
                        && name
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$'))
                        && rhs.trim_start().starts_with("tool(")
                    {
                        exports.push_str(&format!("module.exports.{name}={name};"));
                    }
                }
                code.push_str(body)
            } else {
                code.push_str(line)
            }
            code.push('\n')
        }
        code.push_str(&format!(
            ";{exports}__mgInvoke({},{pi},[{}])",
            serde_json::json!(input),
            factories.join(",")
        ));
        self.call("_initialize", &[])?;
        if self.call("qjs_init", &[])? != 0 {
            return Err(err("JS initialization failed"));
        }
        self.call("qjs_set_memory_limit", &[8 * 1024 * 1024])?;
        let p = self.put("wasm_malloc", &code)?;
        let filename = self.put("wasm_malloc", "plugin.js")?;
        let mut result = self.call(
            "qjs_eval",
            &[
                p,
                code.len() as i32,
                filename,
                if validate { 32 } else { 0 },
            ],
        )?;
        if self.call("qjs_is_exception", &[result])? != 0 {
            return Err(err("Invalid JavaScript or unsupported tool"));
        }
        if validate {
            return Ok("QuickJS".into());
        }
        if self.call("qjs_is_promise", &[result])? != 0 {
            for _ in 0..1024 {
                if self.call("qjs_promise_state", &[result])? != 0
                    || self.call("qjs_execute_pending_job", &[])? <= 0
                {
                    break;
                }
            }
            if self.call("qjs_promise_state", &[result])? != 1 {
                return Err(err("Unresolved promise"));
            }
            result = self.call("qjs_promise_result", &[result])?
        }
        if self.call("qjs_is_string", &[result])? == 0 {
            return Err(err("Expected a string result"));
        }
        let size = self.call("wasm_malloc", &[4])?;
        let value = self.call("qjs_get_string_len", &[result, size])?;
        if value == 0 {
            return Err(err("Invalid result"));
        }
        self.string(value, word(self.memory, &self.store, size as usize)?)
    }
}
fn hermes_tool(src: &str) -> bool {
    src.contains(".register_tool(") && src.lines().any(|line| line.starts_with("def register("))
}

// Resolve the same named raw snippets imported by the browser worker.
fn adapter(name: &str) -> &'static str {
    include_str!("../../web/plugin-adapter.js")
        .split_once(format!("export const {name}=String.raw`").as_str())
        .and_then(|(_, body)| body.split_once('`'))
        .expect("Missing bundled plugin adapter")
        .0
}
const JS: &[u8] = include_bytes!("../../web/plugin-quickjs.wasm");
const PY: &[u8] = include_bytes!("../../web/plugin-micropython.wasm");
pub fn execute(kind: &str, bytes: &[u8], input: &str, validate: bool) -> Res<String> {
    if bytes.is_empty() || bytes.len() > 131072 || input.len() > LIMIT {
        return Err(err("Tool or input too large"));
    }
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    static QUICK: OnceLock<Module> = OnceLock::new();
    static MICRO: OnceLock<Module> = OnceLock::new();
    let engine = ENGINE.get_or_init(|| Engine::new(Config::default().consume_fuel(true)));
    let raw;
    let (module, src) = match kind {
        "js" | "py" => {
            let src = std::str::from_utf8(bytes).map_err(|_| err("Expected UTF-8 source"))?;
            if src.trim().is_empty() || src.contains('\0') {
                return Err(err("Bad source"));
            }
            let (slot, binary) = if kind == "js" {
                (&QUICK, JS)
            } else {
                (&MICRO, PY)
            };
            if slot.get().is_none() {
                let _ = slot.set(Module::new(engine, binary)?);
            }
            (slot.get().unwrap(), src)
        }
        "wasm" => {
            raw = Module::new(engine, bytes)?;
            (&raw, "")
        }
        _ => return Err(err("Unknown format")),
    };
    let trusted = kind != "wasm";
    let mut linker = Linker::<Host>::new(engine);
    let limits = StoreLimitsBuilder::new()
        .memories(1)
        .memory_size(if trusted { 32 << 20 } else { 2 << 20 })
        .tables(1)
        .table_elements(16384)
        .build();
    let mut store = Store::new(
        engine,
        Host {
            limits,
            input: input.as_bytes().to_vec(),
            pos: 0,
            output: vec![],
            stderr: 0,
            closed: [false; 3],
            depth: 0,
        },
    );
    store.limiter(|h| &mut h.limits);
    // Charge the guest for both SDK parsing and execution. Only extend the
    // budget for isolated interpreters loading the larger SDK declarations.
    store.set_fuel(match kind {
        "js" if src.lines().any(|line| {
            line.trim_start().starts_with("import")
                && matches!(
                    line.replace([' ', '\t', ';', '"', '\''], "").as_str(),
                    "import{tool}fromai"
                        | "import{jsonSchema}fromai"
                        | "import{tool,jsonSchema}fromai"
                        | "import{jsonSchema,tool}fromai"
                )
        }) =>
        {
            64_000_000
        }
        "js" if src.contains("pi.registerTool")
            || src.contains("@anthropic-ai/claude-agent-sdk")
            || src.contains("@openai/agents")
            || src.contains("@google/adk")
            || src.contains("@mastra/core/tools")
            || src.contains("@modelcontextprotocol/sdk") =>
        {
            44_000_000
        }
        "js" => 32_000_000,
        // MicroPython's compile-only path parses the escaped source and then
        // compiles the original module, including the uncalled SDK client.
        "py" if src.contains("haystack.tools")
            || hermes_tool(src)
            || src.contains("agents") && src.contains("FunctionTool") =>
        {
            55_000_000
        }
        "py" if src.contains("langchain_core.tools") || src.contains("autogen_core.tools") => {
            40_000_000
        }
        "py" if src.contains("fastmcp") => 45_000_000,
        "py" if src.contains("mcp.server") => 32_000_000,
        "py" if src.contains("smolagents") => 45_000_000,
        "py" if src.contains("google.adk") || src.contains("pydantic_ai") => 36_000_000,
        "py" if src.contains("claude_agent_sdk") => {
            40_000_000 + 8_000 * src.len().min(5_000) as u64
        }
        _ => 25_000_000,
    })?;
    let mut abi = None;
    let mut wasi = false;
    for imp in module.imports() {
        let name = imp.name().to_owned();
        if !trusted && imp.module() == "env" && name == "memory" && !wasi && abi.is_none() {
            let memory = Memory::new(&mut store, MemoryType::new(32, Some(32)))?;
            linker
                .define("env", "memory", memory)
                .map_err(|_| err("Memory import"))?;
            abi = Some(memory);
            continue;
        }
        if !trusted {
            if abi.is_some()
                || imp.module() != "wasi_snapshot_preview1"
                || !matches!(
                    name.as_str(),
                    "fd_read" | "fd_write" | "fd_close" | "fd_seek" | "fd_fdstat_get" | "proc_exit"
                )
            {
                return Err(err("Unsupported Wasm import"));
            }
            wasi = true;
        }
        let ExternType::Func(ty) = imp.ty() else {
            return Err(err("Unexpected import"));
        };
        if !trusted {
            use wasmi::ValType::{I32, I64};
            let params: &[_] = match name.as_str() {
                "fd_read" | "fd_write" => &[I32; 4],
                "fd_fdstat_get" => &[I32; 2],
                "fd_seek" => &[I32, I64, I32, I32],
                _ => &[I32],
            };
            let results: &[_] = if name == "proc_exit" { &[] } else { &[I32] };
            if ty.params() != params || ty.results() != results {
                return Err(err("Wrong WASI signature"));
            }
        }
        linker
            .func_new(imp.module(), imp.name(), ty.clone(), move |c, args, out| {
                import(c, &name, args, out, trusted)
            })
            .map_err(|_| err("Unexpected import"))?;
    }
    if !trusted {
        use wasmi::ValType::I32;
        let valid = if wasi {
            matches!(module.get_export("_start"),Some(ExternType::Func(t)) if t.params().is_empty()&&t.results().is_empty())
                && matches!(module.get_export("memory"), Some(ExternType::Memory(_)))
        } else {
            abi.is_some()
                && matches!(module.get_export("transform"),Some(ExternType::Func(t)) if t.params()==[I32]&&t.results()==[I32])
        };
        if !valid {
            return Err(err("Unsupported Wasm entry point"));
        }
        if validate {
            return Ok(if wasi {
                "WASI Preview 1"
            } else {
                "Mygent Wasm"
            }
            .into());
        }
    }
    let instance = linker.instantiate_and_start(&mut store, module)?;
    let memory = abi
        .or_else(|| instance.get_memory(&store, "memory"))
        .ok_or_else(|| err("Missing memory"))?;
    let mut vm = Vm {
        store,
        instance,
        memory,
    };
    match kind {
        "js" => vm.js(src, input, validate),
        "py" => vm.python(src, input, validate),
        _ if wasi => {
            if let Err(e) = vm.call("_start", &[])
                && e.i32_exit_status() != Some(0)
            {
                return Err(e);
            }
            vm.output()
        }
        _ => {
            memory.write(&mut vm.store, 31 * LIMIT, input.as_bytes())?;
            let len = vm.call("transform", &[input.len() as i32])?;
            vm.string((31 * LIMIT) as i32, len as usize)
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fastmcp_tools() {
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../../tests/rune-script-cases.json")).unwrap();
        for c in cases.iter().filter(|c| {
            matches!(
                c["file"].as_str(),
                Some("fastmcp-server.py" | "fastmcp-tools.py" | "mcp-register.py")
            )
        }) {
            let source = c["source"].as_str().unwrap();
            let args = c["params"].to_string();
            let call = |code: &str, input: &str| execute("py", code.as_bytes(), input, false);
            assert!(execute("py", source.as_bytes(), "", true).is_ok());
            assert_eq!(call(source, &args).unwrap(), c["out"]);
            assert!(call(source, &c["bad"].to_string()).is_err());
            let guarded = source.replace("title='Demo'", "auth=True");
            assert_ne!(guarded, source);
            assert!(call(&guarded, &args).is_err());
        }
    }
    #[test]
    fn openai_function_tool() {
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../../tests/rune-script-cases.json")).unwrap();
        let sample = cases
            .iter()
            .find(|c| c["file"] == "openai-function.py")
            .unwrap();
        let source = sample["source"].as_str().unwrap();
        let call = |code: &str, args: &str| execute("py", code.as_bytes(), args, false);
        assert!(execute("py", source.as_bytes(), "", true).is_ok());
        let args = sample["params"].to_string();
        assert_eq!(call(source, &args).unwrap(), "total:13");
        assert!(call(source, &sample["bad"].to_string()).is_err());
        assert!(call(source, r#"{"rows":[{"value":3,"extra":true}]}"#).is_err());
        assert!(
            call(
                &source.replace("=total)", "=total,needs_approval=True)"),
                &args
            )
            .is_err()
        );
    }
    #[test]
    fn hermes_registration() {
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../../tests/rune-script-cases.json")).unwrap();
        let source = cases.iter().find(|c| c["file"] == "hermes.py").unwrap()["source"]
            .as_str()
            .unwrap();
        let call = |code: &str| {
            execute(
                "py",
                code.as_bytes(),
                r#"{"name":"twice","arguments":{"n":21}}"#,
                false,
            )
        };
        assert!(execute("py", source.as_bytes(), "", true).is_ok());
        assert_eq!(call(source).unwrap(), "42");
        assert!(call(&source.replace("is_async=True", "override=True")).is_err());
        assert!(call(&format!("{source}\n    ctx.register_hook('on_call',twice)")).is_err());
    }
    #[test]
    fn wasm_v1() {
        let bytes = include_bytes!("../../../examples/upper.wasm");
        assert_eq!(execute("wasm", bytes, "Mygent", false).unwrap(), "MYGENT");
        assert!(execute("wasm", bytes, &"x".repeat(65537), false).is_err());
    }
    #[test]
    #[ignore = "Downloads two hash-pinned public Node.js WASI fixtures"]
    fn public_wasi() {
        use sha2::{Digest, Sha256};
        for (name, hash) in [
            (
                "stdin",
                "bdc4289d9a8107fc097de413a2db8aa9e868ec23a83b418d319f9314dac751ba",
            ),
            (
                "write_file",
                "8ee01582ac48ad637b09186754c1667b823bcd2ef9d4c40205b7a7c5095e8504",
            ),
        ] {
            let url = format!(
                "https://raw.githubusercontent.com/nodejs/node/a24a9e0336ce688e73e94e570c47c229e99eaf27/test/wasi/wasm/{name}.wasm"
            );
            let bytes = ureq::get(url)
                .call()
                .unwrap()
                .body_mut()
                .with_config()
                .limit(131072)
                .read_to_vec()
                .unwrap();
            assert_eq!(format!("{:x}", Sha256::digest(&bytes)), hash);
            if name == "stdin" {
                assert_eq!(
                    execute("wasm", &bytes, "Привіт!\nsecond", false).unwrap(),
                    "Привіт!\n"
                );
            } else {
                assert!(execute("wasm", &bytes, "", true).is_err());
            }
        }
    }
    #[test]
    fn scripts() {
        let input = "ласка\n'\"👋";
        for (kind, src) in [
            ("js", "module.exports=s=>s+'!'"),
            ("py", "def transform(s):\n return s+'!'"),
        ] {
            execute(kind, src.as_bytes(), "", true).unwrap();
            assert_eq!(
                execute(kind, src.as_bytes(), input, false).unwrap(),
                format!("{input}!")
            );
        }
        let tool = br#"import { tool } from "@opencode-ai/plugin"
export default tool({ args:{n:tool.schema.number()}, async execute({n}){return String(n+1)} })"#;
        assert_eq!(execute("js", tool, r#"{"n":7}"#, false).unwrap(), "8");
        assert!(execute("js", tool, r#"{"n":"x"}"#, false).is_err());
    }
    #[test]
    fn foreign_tool_policy_is_never_silently_removed() {
        for option in [
            "is_enabled=False",
            "needs_approval=True",
            "tool_input_guardrails=[]",
        ] {
            let source = format!(
                "from agents.tool import function_tool as expose\n@expose({option})\ndef run(): return 1"
            );
            assert!(execute("py", source.as_bytes(), "{}", false).is_err());
        }
    }
    #[test]
    fn isolation() {
        for (kind, src) in [
            ("js", "export default ()=>fetch('https://example.invalid')"),
            ("py", "def main(x):\n return open('secrets').read()"),
            ("js", "function run(){while(true){}}"),
            ("py", "def run(x):\n while True: pass"),
        ] {
            assert!(execute(kind, src.as_bytes(), "", false).is_err());
        }
    }
}
