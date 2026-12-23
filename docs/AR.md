# Brand to AR asset

Turn a product page into a branded 3D asset that opens in AR tools. It runs on your computer, needs no model, and sends your picture nowhere.

In Studio, open **Templates**, choose **Brand to AR asset**, press **Test** and enter a web address. Add a product image if the page does not name one, or if you have a better picture.

You get the brand's colours, fonts and products, a 3D preview you can turn, files to download, and each platform limit marked as met or not.

## The three steps

**Brand Kit** reads one page and up to 12 of its stylesheets. Every colour, font, logo and product says where it was found. What the page does not state is left empty, with a note.

**AR Asset** cuts the product out of its picture, shapes the front, adds a flat back in the brand colour and writes three downloads:

| File | Use |
|---|---|
| GLB | Most 3D and AR tools |
| USDZ | AR on iPhone and iPad |
| Source kit | glTF, texture, MaterialX shader graph and depth map |

**Platform Check** measures the GLB, or any other GLB, against the limits TikTok Effect House and Snapchat Lens Studio publish. Each limit links to its source.

A second template, **AR effect concepts**, gives the Brand Kit to your connected model and asks for three effect ideas.

## Getting a good result

- Use a plain background, or a PNG with a transparent one. A busy background stops the step with an explanation.
- A product close to the background colour, such as white on white, may lose part of its edge. The result warns you when that is likely.
- Set the real width in centimetres. AR shows the product at that size.
- Set **Texture size** to 1024 or less for TikTok.

## What it does not do

- It makes a raised relief, not a full 3D object. The back is flat.
- Without a depth map, the shape is a guess from the outline. For a better one, make a greyscale depth map of the same picture in any tool and give it to the step as **Depth map**.
- It does not run a page's scripts, so sites built entirely in the browser give a thinner kit.
- It does not upload anything. Import the file into Effect House or Lens Studio and submit your effect there.
- The check covers the file only, not memory, frame rate or content review. The limits were read on 23 December 2026 and can change.

Use brands and pictures you have the right to use.
