import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Calculator } from "lucide-react";
import { evaluateExpression, formatValue, isError } from "@/lib/formula";

/** Vue du bloc : saisie de l'expression et résultat recalculé à chaque frappe. */
function CalcView({ node, updateAttributes, selected }: NodeViewProps) {
  const expr = String(node.attrs.expr ?? "");
  const result = expr.trim() ? evaluateExpression(expr) : null;
  const error = isError(result);

  return (
    <NodeViewWrapper className={`calc-block${selected ? " selected" : ""}`} data-calc="">
      <Calculator size={15} className="calc-icon" />
      <input
        className="calc-input"
        value={expr}
        placeholder="Calcul, ex. 1250 * 12 % ou SOMME(4; 8; 15)"
        spellCheck={false}
        onChange={(e) => updateAttributes({ expr: e.target.value })}
        // Les touches restent dans le champ au lieu de piloter l'éditeur.
        onKeyDown={(e) => e.stopPropagation()}
      />
      <span className={`calc-result${error ? " error" : ""}`} title={error ? result.message : undefined}>
        {result === null ? "" : `= ${formatValue(result)}`}
      </span>
    </NodeViewWrapper>
  );
}

/** Bloc de calcul : une formule (syntaxe tableur) évaluée en direct. */
export const CalcBlock = Node.create({
  name: "calc",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return { expr: { default: "" } };
  },

  parseHTML() {
    return [{ tag: "div[data-calc]", getAttrs: (el) => ({ expr: (el as HTMLElement).getAttribute("data-expr") ?? "" }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-calc": "", "data-expr": node.attrs.expr }), node.attrs.expr];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalcView);
  },
});
