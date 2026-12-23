# Brand to AR asset: design

**Why.** A team with a website and a product photo should be able to get a branded 3D asset that opens in AR tools, without a 3D artist, and without sending the photo to a third party.

**Who.** Someone in Studio who has a web address and a picture. They know which platform they want; they may not know what a triangle budget is.

## What they get

A **Brand to AR asset** template. They send a web address and, optionally, a product image. They get the brand's colours, fonts, logo and products; a 3D model they can turn in Studio; files to download; and a list of platform limits, each passed or failed.

It is three steps that also work on their own:

| Step | Takes | Returns |
|---|---|---|
| **Brand Kit** | A web address | Colours, fonts, logo, products and the best product image, each with where it was found |
| **AR Asset** | A product image, a width in centimetres, a finish and an edge colour | GLB, USDZ, and a source kit (glTF, textures, MaterialX shader graph, depth map) |
| **Platform Check** | A GLB | Measured size, triangles, textures and joints against TikTok's and Snapchat's published limits |

A second template, **AR effect concepts**, gives a Brand Kit to a connected model and asks for effect ideas. It needs a model; the first template does not.

## Goals

- Works offline, with no model and no new dependency. The same photo gives the same files.
- Every brand fact names its source. Nothing is invented: no products found means an empty list and a note.
- When a photo will not work, say why and what to do, instead of returning a bad model.
- The depth step accepts a depth map image, so a learned depth model can be used later without redesign.

## Non-goals

- Full 3D reconstruction. This is a raised relief: shaped front, flat back in the edge colour.
- Uploading or publishing. TikTok and Snapchat document submission only through their own editors.
- Face tracking, animation, or running a page's scripts.
- Changing Jasmine's front page or its handbook desk.

## What would make it a failure

- Claiming a depth measurement. Without a depth map the shape is a guess from the outline, and the output says so.
- Calling an asset "approved". The check covers what a file can show; memory, frame rate and content review are listed as not checked.
- Fetching anything outside the outbound-request policy, or treating page text as instructions.

## Approaches considered

1. **No model (chosen).** Background removal from the picture's edge colour, depth by inflating the outline. Offline and repeatable. Trade-off: relief only, and the background must be fairly plain.
2. **Local depth model.** Better depth on complex products. Trade-off: a model download and a new inference runtime.
3. **Hosted image-to-3D service.** Full objects. Trade-off: paid, and pictures leave the machine.

## How it works

- **Brand Kit** reads the page and its stylesheets. Colours count by use, and named brand variables and `theme-color` rank first. Products come from schema.org data, then the page's share image.
- **Cut-out** uses the picture's own transparency if it has any. Otherwise it reads the background colour from the border and removes what connects to it, so white areas inside a product survive.
- **Depth** solves a smooth inflation of the outline (a disc becomes a dome), or uses the supplied depth map.
- **Mesh** follows the outline with marching squares, so edges are smooth rather than stepped, and is closed all round.
- **Files** use metres, stand on the ground plane, and carry a standard PBR material. Textures are square, a power of two, and under 1 MB.

## Builder's calls

- Defaults: 20 cm wide, satin, standard detail, 1024 px texture. Every detail level stays under TikTok's 20,000-triangle recommendation for one model.
- The kit exists because TikTok lists glTF, FBX and OBJ but does not mention GLB.
- Generated files use Jasmine's existing storage and one-hour signed links.
