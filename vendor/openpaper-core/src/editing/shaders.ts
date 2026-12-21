import { displayName } from '../model/labels.ts';
import { OpError } from '../model/ops.ts';
import type { Transaction } from '../model/transaction.ts';
import { applyShaderPropsPatch, shaderPresetProps } from '../shaders/props.ts';
import { shaderDef, shaderPresets, type ShaderProps } from '../shaders/registry.ts';

/**
 * Change a shader layer: apply a preset (its colours, its background as the layer's fill; the layer keeps its own
 * image and the frame it shows) and/or patch params (`null` removes one). Returns the layer's params now.
 */
export function updateShader(tx: Transaction, nodeId: string, change: { preset?: string; params?: Record<string, unknown> }): ShaderProps {
  const node = tx.getNode(nodeId);
  if (!node) throw new OpError(`Node not found: ${nodeId}`);
  const shader = shaderDef(node.component);
  if (!shader) throw new OpError(`Node "${displayName(node)}" is a ${node.component}, not a shader layer`);
  let props: ShaderProps = { ...(node.props ?? {}) };
  let background: string | null | undefined;
  if (change.preset !== undefined) {
    const presets = shaderPresets(shader);
    const preset = presets.find((p) => p.name.toLowerCase() === change.preset!.toLowerCase());
    if (!preset) throw new OpError(`${shader.label} has no preset "${change.preset}". Presets: ${presets.map((p) => p.name).join(', ')}.`);
    const applied = shaderPresetProps(shader, preset.name);
    props = { ...applied.props, ...(props.image ? { image: props.image } : {}), ...(props.frame !== undefined ? { frame: props.frame } : {}) };
    background = applied.background;
  }
  try {
    props = applyShaderPropsPatch(shader, props, change.params ?? {});
  } catch (error) {
    throw new OpError(error instanceof Error ? error.message : String(error));
  }
  tx.updateNode(nodeId, (n) => {
    n.props = props;
    if (background !== undefined) {
      if (background) n.styles.backgroundColor = background;
      else delete n.styles.backgroundColor;
    }
  });
  return props;
}

/** Remember the animation time shader layers are showing (in seconds, to a tenth). Other layers are skipped. */
export function setShaderFrames(tx: Transaction, frames: Record<string, number>): void {
  for (const [id, frame] of Object.entries(frames)) {
    const node = tx.getNode(id);
    if (!node || !shaderDef(node.component) || !Number.isFinite(frame)) continue;
    tx.updateNode(id, (n) => {
      n.props = { ...(n.props ?? {}), frame: Math.max(0, Math.round(frame * 10) / 10) };
    });
  }
}
