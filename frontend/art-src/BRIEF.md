# Art brief: Ripman frontend

You are the artist for Ripman. It is a Cardano app where a project that is owed
treasury milestone payouts sells them today at a discount, and whoever holds
the claim collects the payout when it matures. The look is a sober fintech
with a classical-print signature. Think museum catalogue photography that will
later be turned into a coarse two-tone ordered-dither print in ink and cobalt.
It is NOT fantasy art, NOT neon, NOT glowing, NOT "AI art", and has no gold
leaf, sparkles, lens flares, smoke or floating particles.

## What to produce

Use your image generation tool to make the five source images below. Then
deliver every one as a **transparent-background cutout PNG with a real alpha
channel**:

- RGBA, 8 bits per channel.
- The background is alpha = 0 everywhere outside the subject.
- The subject is alpha = 255, with a clean edge that has at most 1-2 px of
  antialiasing.
- No white halo, no leftover background islands, and no drop shadow or floor
  shadow baked in.

If the image tool can request a transparent background directly, do that.
Otherwise generate the subject on a seamless, pure #FFFFFF background (no
gradient, no floor, no cast shadow, no vignette) and remove the background
yourself in Python (Pillow + numpy are installed). Treat near-white pixels
connected to the image border as background, flood-fill them away, then
feather the edge by 1 px. Keep the white highlights *inside* the subject:
marble highlights are not background.

Save the cutouts to `frontend/art-src/cutouts/<name>.png`, and the raw
generations to `frontend/art-src/raw/<name>.png`. Do not touch any file
outside `frontend/art-src/`.

Every image:

- Is photographic: real museum object photography, soft directional
  key light from the upper left, strong readable value structure (clear
  shadows, mid-tones and highlights). That structure matters because the
  image is dithered later.
- Is greyscale-friendly. Colour does not matter, but tonal contrast does.
- Has a single subject with no text, letters, logos, watermarks, frames,
  pedestals with inscriptions, or extra objects.
- Has the subject sharp edge to edge, with no depth-of-field blur.

## The five images

1. `hero-mercury`: portrait, 1024x1536.
   A Roman marble statue of Mercury (Hermes), god of merchants and commerce,
   seen from the waist up in three-quarter view and turned slightly to the
   viewer's left. He wears the winged petasos (a small winged hat). His right
   hand is raised at chest height and holds a small drawstring coin purse
   (the marsupium) by its neck. A drape (chlamys) hangs over his left
   shoulder. The expression is calm and attentive, not heroic. The top of the
   hat is about 4% below the top edge, and the figure is cut off by the
   bottom edge at the waist, so the bottom of the cutout is a straight crop,
   not a rounded edge. The subject fills about 70% of the width.

2. `vendor-hand`: square, 1024x1024.
   A single marble hand and forearm entering from the lower right and
   offering a small rolled parchment scroll tied with a cord. The scroll is
   held between thumb and two fingers and angled up toward the upper left.
   The forearm is cut off by the bottom-right edge (a straight crop). Fine
   classical sculpture: visible knuckles and veins, with chips in the marble
   allowed.

3. `investor-scale`: square, 1024x1024.
   An antique bronze balance scale (a Roman libra/statera with two hanging
   pans), front view and slightly from above. The left pan sits lower and
   holds a small stack of plain coins; the right pan is empty and higher.
   It is a patinated, aged object with no ornament text, and the whole
   scale is inside the frame with about 8% margin.

4. `keeper-key`: square, 1024x1024.
   A large antique iron key and a small brass-and-glass hourglass lying
   diagonally together, photographed from directly above (flat lay). The
   key's bow is at the upper left and its bit at the lower right. The
   hourglass rests across the key shaft, with sand mostly in the lower
   bulb. The whole group is inside the frame with about 8% margin.

5. `column-fragment`: landscape, 1536x1024.
   A broken Ionic marble column capital, one volute fully visible on the
   right and the left side broken off with a rough fracture surface. It is
   seen slightly from below. The fragment is cut off by the bottom edge (a
   straight crop) and spans about 80% of the width.

## Deliverable check (do this before you finish)

For every cutout, print a line with: name, size, mode, % of alpha==0 pixels,
% of alpha==255 pixels, and whether any pixel at the image border other
than the intentional straight crop edges is non-transparent. Redo any image
that fails the brief (wrong crop, text in it, background left over, shadow
baked in, subject touching edges it should not). Finish with a short list of
the files written.
