import { FINISHES, linearRgb, type AssetParts } from './gltf.ts';

/** The two materials as a MaterialX node graph, for shader editors that read it. The texture sits beside the file. */
export function writeMaterialX(p: AssetParts): string {
  const { roughness, metallic } = FINISHES[p.finish];
  const surface = (name: string, colour: string) => `  <standard_surface name="${name}_surface" type="surfaceshader">
    <input name="base" type="float" value="1" />
    ${colour}
    <input name="metalness" type="float" value="${metallic}" />
    <input name="specular_roughness" type="float" value="${roughness}" />
  </standard_surface>
  <surfacematerial name="${name}" type="material">
    <input name="surfaceshader" type="surfaceshader" nodename="${name}_surface" />
  </surfacematerial>
`;
  return `<?xml version="1.0"?>
<materialx version="1.39" colorspace="lin_rec709">
  <nodegraph name="front_graph">
    <texcoord name="coordinates" type="vector2" />
    <image name="picture" type="color3">
      <input name="file" type="filename" value="${p.name}.jpg" colorspace="srgb_texture" />
      <input name="texcoord" type="vector2" nodename="coordinates" />
      <input name="uaddressmode" type="string" value="clamp" />
      <input name="vaddressmode" type="string" value="clamp" />
    </image>
    <output name="colour" type="color3" nodename="picture" />
  </nodegraph>
${surface('front', '<input name="base_color" type="color3" nodegraph="front_graph" output="colour" />')}${surface('edge', `<input name="base_color" type="color3" value="${linearRgb(p.edge).map((v) => Number(v.toFixed(5))).join(', ')}" />`)}</materialx>
`;
}
