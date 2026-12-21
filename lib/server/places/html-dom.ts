import { appendChild, removeElement, textContent } from "domutils";
import { Text, type AnyNode, type Document, type Element } from "domhandler";
import { parse } from "parse5";
import { adapter } from "parse5-htmlparser2-tree-adapter";
import { selectAll, selectOne } from "css-select";

/** Keep the HTML5 document structure used by image verification and offer crawling. */
export function parseHtml(html: string): Document {
  // The adapter uses domhandler 5 types. Its nodes expose the same fields used by
  // css-select and domutils with domhandler 6.
  return parse(html, { treeAdapter: adapter }) as unknown as Document;
}

export function queryAll(root: AnyNode, selector: string): Element[] {
  return selectAll<AnyNode, Element>(selector, root);
}

export function queryOne(root: AnyNode, selector: string): Element | null {
  return selectOne<AnyNode, Element>(selector, root);
}

export function removeElements(root: AnyNode, selector: string): void {
  for (const el of queryAll(root, selector)) removeElement(el);
}

export function appendSpace(root: AnyNode, selector: string): void {
  for (const el of queryAll(root, selector)) appendChild(el, new Text(" "));
}

export function textOf(node: AnyNode | readonly AnyNode[] | null | undefined): string {
  if (!node) return "";
  if (Array.isArray(node)) return node.map((item) => textContent(item)).join("");
  return textContent(node as AnyNode);
}

export function attrOf(el: Element | null | undefined, name: string): string | undefined {
  return el?.attribs?.[name.toLowerCase()];
}

export function bodyOf(doc: Document): AnyNode {
  return queryOne(doc, "body") ?? doc;
}
