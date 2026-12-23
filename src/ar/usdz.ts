import { FINISHES, identifier, linearRgb, type AssetParts } from './gltf.ts';
import type { Mesh } from './relief.ts';
import { storeZip } from './zip.ts';

const number = (v: number) => String(Number(v.toFixed(6)) || 0);

function tuples(a: Float32Array, n: 2 | 3, flipV = false): string {
  const out: string[] = [];
  for (let i = 0; i < a.length; i += n) out.push(n === 3 ? `(${number(a[i]!)}, ${number(a[i + 1]!)}, ${number(a[i + 2]!)})` : `(${number(a[i]!)}, ${number(flipV ? 1 - a[i + 1]! : a[i + 1]!)})`);
  return `[${out.join(', ')}]`;
}

function extent(p: Float32Array): string {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  p.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3]!, v);
    max[i % 3] = Math.max(max[i % 3]!, v);
  });
  return `[(${min.map(number).join(', ')}), (${max.map(number).join(', ')})]`;
}

/** The model for iPhone and iPad AR: a USD scene and its texture in an aligned, uncompressed ZIP. */
export function writeUsdz(p: AssetParts): Uint8Array {
  const root = identifier(p.name);
  const { roughness, metallic } = FINISHES[p.finish];
  const mesh = (name: string, m: Mesh, material: string) => `
    def Mesh "${name}" (
        prepend apiSchemas = ["MaterialBindingAPI"]
    )
    {
        float3[] extent = ${extent(m.positions)}
        int[] faceVertexCounts = [${new Array(m.indices.length / 3).fill(3).join(', ')}]
        int[] faceVertexIndices = [${m.indices.join(', ')}]
        rel material:binding = </${root}/Materials/${material}>
        normal3f[] normals = ${tuples(m.normals, 3)} (
            interpolation = "vertex"
        )
        point3f[] points = ${tuples(m.positions, 3)}
        texCoord2f[] primvars:st = ${tuples(m.uvs, 2, true)} (
            interpolation = "vertex"
        )
        uniform token subdivisionScheme = "none"
    }
`;
  const surface = (material: string, colour: string) => `            def Shader "Surface"
            {
                uniform token info:id = "UsdPreviewSurface"
                ${colour}
                float inputs:metallic = ${metallic}
                float inputs:roughness = ${roughness}
                token outputs:surface
            }
            token outputs:surface.connect = </${root}/Materials/${material}/Surface.outputs:surface>
`;
  const usda = `#usda 1.0
(
    defaultPrim = "${root}"
    metersPerUnit = 1
    upAxis = "Y"
)

def Xform "${root}" (
    assetInfo = {
        string name = "${root}"
    }
    kind = "component"
)
{${mesh('Front', p.relief.front, 'FrontMaterial')}${mesh('Body', p.relief.body, 'EdgeMaterial')}
    def Scope "Materials"
    {
        def Material "FrontMaterial"
        {
${surface('FrontMaterial', `color3f inputs:diffuseColor.connect = </${root}/Materials/FrontMaterial/Texture.outputs:rgb>`)}
            def Shader "Texture"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @textures/front.jpg@
                token inputs:sourceColorSpace = "sRGB"
                float2 inputs:st.connect = </${root}/Materials/FrontMaterial/Coordinates.outputs:result>
                token inputs:wrapS = "clamp"
                token inputs:wrapT = "clamp"
                float3 outputs:rgb
            }

            def Shader "Coordinates"
            {
                uniform token info:id = "UsdPrimvarReader_float2"
                string inputs:varname = "st"
                float2 outputs:result
            }
        }

        def Material "EdgeMaterial"
        {
${surface('EdgeMaterial', `color3f inputs:diffuseColor = (${linearRgb(p.edge).map(number).join(', ')})`)}        }
    }
}
`;
  return storeZip([{ name: `${p.name}.usda`, bytes: Buffer.from(usda, 'utf8') }, { name: 'textures/front.jpg', bytes: p.texture }], 64);
}
