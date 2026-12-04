import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The corner radii come from one scale, the --radius-* tokens in globals.css: no raw radius anywhere else. A class
 * names a step of the scale (rounded-md, rounded-t-lg, rounded-full), never an arbitrary value or the bare `rounded`;
 * CSS uses var(--radius-*); a canvas reads the token (globe-map.ts chipImage).
 */
const SRC = path.resolve(import.meta.dirname, "..");
const CSS_FILE = path.join(SRC, "app", "globals.css");

const stripCssComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The steps the theme defines: --radius-xs and so on (Tailwind's own `full` and `none` are static). */
function scale(): Set<string> {
  const css = stripCssComments(readFileSync(CSS_FILE, "utf8"));
  const steps = [...css.matchAll(/--radius-([a-z0-9]+)\s*:/g)].map((m) => m[1]);
  return new Set([...steps, "full", "none"]);
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(tsx?|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const SIDE = "(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|es|ee)";
const ROUNDED = new RegExp(`^-?rounded(?:-${SIDE})?(?:-(.+))?$`);

/** What is wrong with one class name, or null: it is not a radius class, or it names a step of the scale. */
function badClass(token: string, steps: Set<string>): string | null {
  // Variants (`xl:`, `max-[340px]:`) come before the last colon outside brackets; `!` marks important.
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < token.length; i++) {
    if (token[i] === "[" || token[i] === "(") depth++;
    else if (token[i] === "]" || token[i] === ")") depth--;
    else if (token[i] === ":" && depth === 0) cut = i + 1;
  }
  const name = token.slice(cut).replace(/^!|!$/g, "");
  if (/^\[border(?:-[a-z]+)*-radius:/.test(name)) return "an arbitrary radius property";
  const m = ROUNDED.exec(name);
  if (!m) return null;
  if (m[1] === undefined) return "the bare rounded class (name a step)";
  if (!steps.has(m[1])) return `"${m[1]}" is not a step of the scale`;
  return null;
}

/**
 * Raw radii in one TS or TSX file: a radius class off the scale in any string (template parts included; comments are
 * not read), a style's borderRadius, a canvas roundRect with a literal radius.
 */
function rawRadiiInScript(file: string, steps: Set<string>, text = readFileSync(file, "utf8")): string[] {
  const found: string[] = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const line = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const where = (l: number) => `${path.relative(SRC, file)}:${l}`;
  const literal = (node: ts.Node): boolean => ts.isNumericLiteral(node) || (ts.isParenthesizedExpression(node) && literal(node.expression)) || (ts.isPrefixUnaryExpression(node) && literal(node.operand));
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      for (const token of node.text.split(/\s+/)) {
        const bad = token && badClass(token, steps);
        if (bad) found.push(`${where(line(node))} ${token}: ${bad}`);
      }
    }
    if (ts.isPropertyAssignment(node) && /^"?border\w*Radius"?$/i.test(node.name.getText(source)) && !/var\(--radius-/.test(node.initializer.getText(source))) {
      found.push(`${where(line(node))} ${node.getText(source)}: a borderRadius not from the scale`);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "roundRect") {
      const radius = node.arguments[4];
      if (radius && literal(radius)) found.push(`${where(line(node))} ${node.getText(source)}: a canvas radius not from the scale`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Raw radii in a stylesheet: any border radius that is not made of var(--radius-*) and zeros. */
function rawRadiiInCss(file: string, css = readFileSync(file, "utf8")): string[] {
  const found: string[] = [];
  const body = stripCssComments(css);
  for (const m of body.matchAll(/(border(?:-[a-z]+)*-radius)\s*:\s*([^;}]+)/g)) {
    const rest = m[2].replace(/var\(--radius-[a-z0-9]+\)/g, "").replace(/\b0\b/g, "").trim();
    if (rest) found.push(`${path.relative(SRC, file)} ${m[1]}: ${m[2].trim()}`);
  }
  return found;
}

describe("the radius scale", () => {
  const steps = scale();

  it("defines a few steps in globals.css", () => {
    expect([...steps].filter((s) => s !== "full" && s !== "none").length).toBeGreaterThanOrEqual(3);
  });

  it("is the only source of a corner radius in src", () => {
    const found = files(SRC).flatMap((f) => (f.endsWith(".css") ? rawRadiiInCss(f) : rawRadiiInScript(f, steps)));
    expect(found).toEqual([]);
  });

  it("catches each kind of raw radius", () => {
    expect(badClass("rounded-[10px]", steps)).not.toBeNull();
    expect(badClass("rounded", steps)).not.toBeNull();
    expect(badClass("xl:rounded-2xl", steps)).not.toBeNull();
    expect(badClass("max-[340px]:rounded-b-[3px]", steps)).not.toBeNull();
    expect(badClass("[border-radius:3px]", steps)).not.toBeNull();
    expect(badClass("rounded-full", steps)).toBeNull();
    expect(badClass("rounded-t-full", steps)).toBeNull();
    expect(badClass("flex", steps)).toBeNull();
    expect(rawRadiiInCss(CSS_FILE, ".a { border-radius: 24px 24px 0 0; }")).toHaveLength(1);
    expect(rawRadiiInCss(CSS_FILE, ".a { border-radius: var(--radius-lg) var(--radius-lg) 0 0; }")).toHaveLength(0);
    const tsx = (text: string) => rawRadiiInScript("fixture.tsx", steps, text);
    expect(tsx('const a = <div className="rounded-md" />;')).toHaveLength(0);
    expect(tsx('const a = <div className={`flex ${on ? "rounded-xl" : ""}`} />;')).toHaveLength(1);
    expect(tsx("const a = <div style={{ borderRadius: 6 }} />;")).toHaveLength(1);
    expect(tsx('const a = <div style={{ borderRadius: "var(--radius-md)" }} />;')).toHaveLength(0);
    expect(tsx("ctx.roundRect(0, 0, 10, 10, 4);")).toHaveLength(1);
    expect(tsx("ctx.roundRect(0, 0, 10, 10, corner);")).toHaveLength(0);
    // Comments are not read.
    expect(tsx("// a rounded-[3px] corner\nconst x = 1;")).toHaveLength(0);
  });
});
