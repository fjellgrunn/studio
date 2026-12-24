import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const file = (f) => readFileSync(f, "utf8");
const data = (f) => readFileSync(f).toString("base64");
const escapeHTML = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const notice = [
  ["Fjell Studio and code samples · Apache 2.0", "LICENSE"],
  ["DM Sans · SIL Open Font License", "assets/OFL.txt"],
  ["GraphQL.js", "node_modules/graphql/LICENSE"],
  ["sql.js", "node_modules/sql.js/LICENSE"],
]
  .map(
    ([title, path]) =>
      "<h3>" +
      title +
      '</h3><pre tabindex="0">' +
      escapeHTML(file(path)) +
      "</pre>",
  )
  .join("\n");
await build({
  entryPoints: ["src/engine.ts"],
  bundle: true,
  packages: "external",
  platform: "node",
  format: "esm",
  outfile: "build/engine.mjs",
});
// Inline the SQLite binary. Handle rejection from the real WebAssembly
// instance as well as missing support. The Emscripten hook prevents a
// failed asynchronous instantiation from escaping the loader promise.
const engine = (name) =>
  "(() => {\n" +
  file("node_modules/sql.js/dist/sql-" + name + ".js") +
  "\nreturn initSqlJs;})()";
const sql = `window.initSqlJs=async function(){
 const fallback=()=>{document.getElementById('runtime').textContent='JavaScript';return ${engine("asm")}()}

 if(typeof WebAssembly==="undefined") return fallback()
 try{
  const bytes=Uint8Array.from(atob("${data("node_modules/sql.js/dist/sql-wasm-browser.wasm")}"), c=>c.charCodeAt(0))
  const runtime=await new Promise((resolve,reject)=>{
    ${engine("wasm-browser")}({
      instantiateWasm(imports,receive){
        Promise.resolve().then(()=>WebAssembly.instantiate(bytes,imports))
          .then(({instance,module})=>receive(instance,module)).catch(reject)
        return {}
      }
    }).then(resolve,reject)
  })
  document.getElementById('runtime').textContent='WebAssembly'
  return runtime
 }catch{return fallback()}
}`;
const app = await build({
  entryPoints: ["src/app.ts"],
  bundle: true,
  write: false,
  loader: { ".svg": "dataurl" },
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "embedded-sql",
      setup(api) {
        api.onResolve({ filter: /^sql\.js$/ }, () => ({
          path: "sql",
          namespace: "local",
        }));
        api.onLoad({ filter: /.*/, namespace: "local" }, () => ({
          contents: "export default window.initSqlJs",
        }));
      },
    },
  ],
});
const script = (s) => s.replace(/<\/script/gi, "<\\/script");
const parts = {
  favicon: data("assets/favicon.svg"),
  css: file("src/style.css").replace("__FONT__", data("assets/dm-sans.woff2")),
  notice,
  sql: script(sql),
  app: script(app.outputFiles[0].text),
};
const html = file("src/index.html").replace(/@@(\w+)@@/g, (_, key) => {
  if (!Object.hasOwn(parts, key)) throw Error(key);
  return parts[key];
});
mkdirSync("dist", { recursive: true });
writeFileSync("dist/index.html", html);
console.log(
  "Wrote standalone dist/index.html",
  Buffer.byteLength(html),
  "bytes",
);
