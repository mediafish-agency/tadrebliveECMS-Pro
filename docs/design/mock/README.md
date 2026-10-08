# M1.1 static mock: home and pricing ("Signal Pro")

Milestone M1.1 of `docs/SAAS-DESIGN.md` §9: the owner approves the look of the public site before the block library
(S1, `apps/api/src/site-kit/**`) is built. These pages are that look, at full fidelity, with real product content.
**Status: pending owner approval.** The blocks they use are mapped to the p1-0 catalog in `docs/DESIGN.md` §9.5; the
catalog changes they need (or the trims if refused) are in §9.5.1 and must be settled before sign-off.

| File | What it is |
|---|---|
| `home.html` | Arabic home page (RTL): announcement, header, split hero with CSS device frames, trust bar, problem → solution, feature bento (10 features), product tour (5 CSS-only tabs), «كيف تبدأ», placeholder testimonials, pricing teaser, FAQ, CTA band, footer |
| `pricing.html` | Arabic pricing page: monthly/yearly toggle (no JS), the plan card in both states (A «تواصل معنا», B with an illustrative price marked «سعر توضيحي»), everything included, trial timeline, payment methods (text chips), billing FAQ, CTA |
| `home-en.html` | The English home page (LTR), the same blocks and CSS, to prove the bilingual layout |
| `signal-pro.css` | The Signal Pro tokens and blocks (source of truth; documented in `docs/DESIGN.md` § Public sites) |
| `mock-screens.css` | The HTML/CSS mock screens of the real app (block `mock-screen`) |
| `build.mjs` | Inlines the two stylesheets, the icon sprite, the brand mark and the tadreb.live logo into each page |
| `shots.mjs` | Playwright screenshots at 390 and 1440 px (full page, plus the yearly prices and the other tour tabs), an optional axe run, and the gate: no horizontal overflow, no console error, no mock-screen text below 6px (also checked at 360, 768 and 1101, every tour tab) |
| `shots/*.png` | The screenshots (palette-compressed) |

## Viewing

Open the HTML files directly in a browser (`file://` works). Each page is self-contained: all CSS is inline, there is
no JavaScript at all (the price toggle and the tour tabs are radio buttons), and the only external request is Google
Fonts (Rubik), which production replaces with the self-hosted `rubik-*.woff2` already shipped by the app.

Dashed purple boxes marked **M1.1** are review notes for the owner. They are not part of the design and never ship.

## Rebuilding and checking

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
node docs/design/mock/build.mjs                       # after editing a .css file or a <!--@marker-->
node docs/design/mock/shots.mjs                       # screenshots into docs/design/mock/shots
node docs/design/mock/shots.mjs --axe=/path/to/axe-core/axe.min.js   # + axe (WCAG 2.0–2.2 A/AA + best practice)
# optional: palette-compress the PNGs before committing (flat UI → visually lossless, about 60% smaller)
python3 -c "import glob;from PIL import Image;[Image.open(f).convert('RGB').quantize(256,method=0,dither=0).save(f,optimize=True) for f in glob.glob('docs/design/mock/shots/*.png')]"
```

axe-core is not a repo dependency; any `axe.min.js` (4.x) works. Last run (axe 4.11.3): 0 violations on all six
page × width combinations, 0 horizontal overflow and no text below 6px at 360/390/768/1101/1440, 0 console errors.
axe does not check pseudo-element backgrounds (the check ticks), so their contrast is set by hand (DESIGN §9.11).

The shots stay PNG (the brief asks for `shots/*.png`), palette-compressed. Every regeneration adds about 2 MB to the
branch history; squash-merge the branch, or keep only the six full-page shots if history size matters.

## What the mock decides (for the owner)

1. **Look:** warm-paper and white bands with charcoal contrast bands; the tadreb.live chevron leads every section title
   (the app's `.signal-title`); red only on the one primary CTA per section; Rubik throughout; numbers left to right.
2. **Hero thesis:** «مركزك التعليمي في نظام واحد», shown as the real flow of a day: card scan → check-in → payment
   and thermal receipt → the guardian's WhatsApp message with the marks. The overlapping phone and receipt hide what
   they cover (no half-covered labels, no second red button); on phones the hero is one legible screen.
3. **Mock screens, not screenshots:** every product picture is HTML/CSS built from the live app's screens and strings
   (reception screen, attendance sheet, kiosk, student account, results page, dashboard, receipt, student card). They
   stay sharp at any width, cost no image bytes and are translated with the page.
4. **Pricing:** one plan; «تواصل معنا» until prices are set; prices VAT-inclusive with the saving computed.

## Open points the mock does not settle

- Real testimonials (written consent needed), real prices, and the company's legal name for the footer.
- Payment-method marks on `/pricing` (DESIGN §9.8): self-hosted marks per the Fawry merchant agreement, or the chips.
- Signup mode: home step 1 shows instant signup (a code); while production runs assisted signup, its review note
  gives the text to publish instead (`docs/design/copy/home.md`).
- The example center `alnour` must be reserved in `RESERVED_SLUGS` before launch (`docs/design/copy/README.md`).
- The desktop app is marked «قريبًا» because downloads are paused (`DESKTOP_DOWNLOADS_ENABLED=false`).
- `home-en.html` links to the Arabic `pricing.html` (no English pricing mock was in scope).
