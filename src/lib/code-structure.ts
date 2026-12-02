import type { Language } from "@codemirror/language";
import { Text } from "@codemirror/state";
import { fileLanguage } from "./file-code";
import { editorText, type CodeRange } from "./file-document";

type SyntaxNode = ReturnType<Language["parser"]["parse"]>["topNode"];

export type StructureKind =
  "class" | "interface" | "enum" | "type" | "function" | "method" | "field";

export type StructureSymbol = {
  name: string;
  signature: string;
  kind: StructureKind;
  from: number;
  to: number;
  nameFrom: number;
  nameTo: number;
  children: StructureSymbol[];
};

type Flavor = "java" | "python" | "javascript";
type Declaration = { kind: StructureKind; names: string[]; bodies?: string[] };

const declarations: Record<string, Declaration> = {
  ClassDeclaration: {
    kind: "class",
    names: ["Definition", "VariableDefinition"],
    bodies: ["ClassBody"],
  },
  ClassDefinition: { kind: "class", names: ["VariableName"], bodies: ["Body"] },
  RecordDeclaration: { kind: "class", names: ["Definition"], bodies: ["RecordBody"] },
  RecordComponent: { kind: "field", names: ["Definition"] },
  InterfaceDeclaration: {
    kind: "interface",
    names: ["Definition", "TypeDefinition"],
    bodies: ["InterfaceBody", "ObjectType"],
  },
  AnnotationTypeDeclaration: {
    kind: "interface",
    names: ["Identifier"],
    bodies: ["AnnotationTypeBody"],
  },
  EnumDeclaration: { kind: "enum", names: ["Definition", "TypeDefinition"], bodies: ["EnumBody"] },
  TypeAliasDeclaration: { kind: "type", names: ["TypeDefinition"], bodies: ["ObjectType"] },
  NamespaceDeclaration: { kind: "type", names: ["VariableDefinition"], bodies: ["Block"] },
  FunctionDefinition: { kind: "function", names: ["VariableName"], bodies: ["Body"] },
  FunctionDeclaration: { kind: "function", names: ["VariableDefinition"] },
  AmbientFunctionDeclaration: { kind: "function", names: ["VariableDefinition"] },
  MethodDeclaration: {
    kind: "method",
    names: ["Definition", "PropertyDefinition", "PrivatePropertyDefinition"],
  },
  ConstructorDeclaration: { kind: "method", names: ["Definition"] },
  CompactConstructorDeclaration: { kind: "method", names: ["Definition"] },
  AnnotationTypeElementDeclaration: { kind: "method", names: ["Identifier"] },
  MethodType: { kind: "method", names: ["PropertyDefinition"] },
  PropertyDeclaration: {
    kind: "field",
    names: ["PropertyDefinition", "PrivatePropertyDefinition"],
  },
  PropertyType: { kind: "field", names: ["PropertyDefinition"] },
  EnumConstant: { kind: "field", names: ["Definition"] },
};

const wrappers = new Set([
  "AmbientDeclaration",
  "DecoratedStatement",
  "EnumBodyDeclarations",
  "ExportDeclaration",
  "StatementGroup",
]);

export function structureLanguage(path: string): Flavor | null {
  if (/\.java$/i.test(path)) return "java";
  if (/\.pyi?$/i.test(path)) return "python";
  if (/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path)) return "javascript";
  return null;
}

function firstChild(node: SyntaxNode, types: string[]): SyntaxNode | null {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (types.includes(child.name)) return child;
  }
  return null;
}

function structureSymbols(root: SyntaxNode, text: string, flavor: Flavor): StructureSymbol[] {
  function symbol(
    kind: StructureKind,
    node: SyntaxNode,
    name: SyntaxNode,
    children: StructureSymbol[] = [],
  ): StructureSymbol {
    const params = firstChild(node, ["FormalParameters", "ParamList", "RecordHeader"]);
    const signature = params
      ? text.slice(params.from, params.to).replace(/\s+/g, " ")
      : kind === "method" && node.name === "AnnotationTypeElementDeclaration"
        ? "()"
        : "";
    return {
      kind,
      name: text.slice(name.from, name.to),
      signature,
      from: Math.min(node.from, name.from),
      to: node.to,
      nameFrom: name.from,
      nameTo: name.to,
      children,
    };
  }

  function scan(container: SyntaxNode, owner?: StructureKind): StructureSymbol[] {
    const result: StructureSymbol[] = [];
    for (let node = container.firstChild; node; node = node.nextSibling) {
      const type = node.name;
      if (wrappers.has(type)) {
        result.push(...scan(node, owner));
        continue;
      }
      const declaration = Object.hasOwn(declarations, type) ? declarations[type] : undefined;
      if (declaration) {
        const name = firstChild(node, declaration.names);
        if (!name || name.from === name.to) continue;
        const kind =
          type === "FunctionDefinition" && owner === "class" ? "method" : declaration.kind;
        const body = declaration.bodies && firstChild(node, declaration.bodies);
        const header = node.getChild("RecordHeader");
        const children = header ? scan(header, kind) : [];
        if (body) children.push(...scan(body, kind));
        result.push(symbol(kind, node, name, children));
      } else if (type === "FieldDeclaration" || type === "ConstantDeclaration") {
        for (const field of node.getChildren("VariableDeclarator")) {
          const name = field.getChild("Definition");
          if (name) result.push(symbol("field", field, name));
        }
      } else if (
        flavor === "python" &&
        type === "AssignStatement" &&
        owner !== "function" &&
        owner !== "method"
      ) {
        const name = node.firstChild;
        if (
          name?.name === "VariableName" &&
          ["AssignOp", "TypeDef"].includes(name.nextSibling?.name ?? "")
        ) {
          result.push(symbol("field", node, name));
        }
      } else if (type === "VariableDeclaration" && flavor === "javascript") {
        for (const name of node.getChildren("VariableDefinition")) {
          const annotation = name.nextSibling;
          const operator =
            annotation?.name === "TypeAnnotation" ? annotation.nextSibling : annotation;
          const value = operator?.name === "Equals" ? operator.nextSibling : null;
          const callable = value && ["ArrowFunction", "FunctionExpression"].includes(value.name);
          result.push(symbol(callable ? "function" : "field", value ?? name, name));
        }
      } else if (owner === "enum" && type === "PropertyName") {
        result.push(symbol("field", node, node));
      }
    }
    return result;
  }

  return scan(root);
}

export async function readCodeStructure(path: string, text: string) {
  const flavor = structureLanguage(path);
  const mode = fileLanguage(path) ?? (flavor === "python" ? fileLanguage("source.py") : undefined);
  const source = editorText(text);
  const support = flavor && mode && (await mode.load());
  const symbols = support
    ? structureSymbols(support.language.parser.parse(source).topNode, source, flavor)
    : [];
  return { symbols, source: Text.of(source.split("\n")) };
}

export function structureRange(source: Text, symbol: StructureSymbol): CodeRange {
  function position(offset: number) {
    const line = source.lineAt(offset);
    return { line: line.number - 1, character: offset - line.from };
  }
  return { start: position(symbol.nameFrom), end: position(symbol.nameTo) };
}

export function currentStructureSymbol(
  symbols: StructureSymbol[],
  caret: number,
): StructureSymbol | undefined {
  for (const symbol of symbols) {
    if (symbol.from <= caret && (caret < symbol.to || caret === symbol.nameTo)) {
      return currentStructureSymbol(symbol.children, caret) ?? symbol;
    }
  }
}
