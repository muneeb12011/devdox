// src/proof/facts.ts
// Turns a source file into the plain facts that rules ask about.
import ts from "typescript";

export interface Fact {
  name: string;
  line: number;
}
export interface Facts {
  imports: Fact[];
  calls: Fact[];
}

const SCRIPT = /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;
const PYTHON = /\.py$/;

export const canReadImports = (path: string) => SCRIPT.test(path) || PYTHON.test(path);
export const canReadCalls = (path: string) => SCRIPT.test(path);

const cache = new Map<string, Facts>();

export function factsOf(path: string, key: string, text: string): Facts {
  const ext = path.slice(path.lastIndexOf("."));
  const id = `${key}${ext}`;
  let facts = cache.get(id);
  if (!facts) {
    facts = SCRIPT.test(path) ? scriptFacts(path, text) : PYTHON.test(path) ? pythonFacts(text) : { imports: [], calls: [] };
    if (cache.size > 20000) cache.clear();
    cache.set(id, facts);
  }
  return facts;
}

function scriptFacts(path: string, text: string): Facts {
  // Plain .js files often hold JSX, so only .ts, .mts and .cts are read without it.
  const kind = /\.(ts|mts|cts)$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, kind);
  const facts: Facts = { imports: [], calls: [] };
  const lineOf = (node: ts.Node) => src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1;
  const addImport = (node: ts.Node | undefined) => {
    if (node && ts.isStringLiteralLike(node)) facts.imports.push({ name: node.text, line: lineOf(node) });
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) addImport(node.moduleSpecifier);
    else if (ts.isExternalModuleReference(node)) addImport(node.expression);
    else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = dottedName(node.expression);
      if (callee === "require" || node.expression.kind === ts.SyntaxKind.ImportKeyword) addImport(node.arguments?.[0]);
      else if (callee) facts.calls.push({ name: callee, line: lineOf(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return facts;
}

function dottedName(node: ts.Expression): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (node.kind === ts.SyntaxKind.ThisKeyword) return "this";
  if (ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) return dottedName(node.expression);
  if (ts.isPropertyAccessExpression(node)) {
    const left = dottedName(node.expression);
    return left && `${left}.${node.name.text}`;
  }
  return null;
}

function pythonFacts(text: string): Facts {
  const imports: Fact[] = [];
  text.split("\n").forEach((row, i) => {
    const from = row.match(/^\s*from\s+([.\w]+)\s+import\b/);
    if (from) imports.push({ name: from[1], line: i + 1 });
    const plain = row.match(/^\s*import\s+([^#]+)/);
    if (plain) {
      for (const part of plain[1].split(",")) {
        const name = part.trim().split(/\s/)[0];
        if (/^[\w.]+$/.test(name)) imports.push({ name, line: i + 1 });
      }
    }
  });
  return { imports, calls: [] };
}
