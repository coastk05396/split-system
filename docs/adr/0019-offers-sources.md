---
status: accepted
---

# Offers come from one source: coupondm

The Offers board replaces the personal spending statistics page and needs current store promotions without any partner feed. We read one aggregator, coupondm (台灣優惠券大全), once a day at 06:00 Taipei and store the brand, title, validity dates and the post's featured image URL. It was fetched successfully from a Cloudflare Worker on 2026-11-30.

## Decision

1. **coupondm's public WordPress REST API is the only source**: posts filtered by category, asking only for id, date, title, categories and featured image URL. One brand-to-category table in code maps each tracked brand (and Today's BOGO) to its coupondm category; adding or dropping a brand is a one-line change.
2. **Dates come from the title**: `【YYYY/M/D 止】` (with or without a space) ends then and starts on the post date; `【YYYY/M/D-M/D】` gives both; `【YYYY/M/D 當日…】` starts and ends that day. A post with no parseable date is dropped.
3. **Daily roundup posts are dropped**: coupondm's "今天飲料買一送一…（每日更新）" articles list many brands and are tagged under each of them; they are not one brand's Offer.
4. **Titles are cleaned by fixed rules, never rewritten**: the brand before `》`, emoji, the `【…】` date and a trailing `促銷目錄 優惠內容` are removed; other `【…】` lose their brackets but keep their text; `！`, `!`, `～` are removed; `》` and `｜` become spaces; curly quotes become straight; the Offer's own brand name and its aliases (such as Costco, 7-11, FamilyMart) are removed from the rest of the title; a space separates Chinese from Latin text. Long titles are not cut. AI rewriting was rejected because it could misstate the deal.
5. **One post is one Offer**: a hypermarket or supermarket flyer (Costco included) is one Offer per campaign.
6. **Today's BOGO** reads coupondm's 買一送一 category, any brand, valid today; brands outside the Offer Categories appear only there.
7. **A failed run is logged and keeps the previous Offers**; the board shows its last update date.
8. **Image, no link**: each Offer shows the post's featured image (for a coupon, the coupon with its barcode; otherwise the poster), hotlinked from coupondm's image CDN at a resized width; tapping opens it full screen for the counter. A missing or broken image falls back to the brand chip. No link to coupondm or the brand is stored or shown.

## Consequences

- Images are hotlinked: if coupondm changes or blocks them, Offers fall back to brand chips; copying images into our own storage (R2) is deferred until that happens.
- Every Offer is second-hand, and the whole board depends on one third party: if coupondm changes its API or blocks Cloudflare, the board freezes on its last Offers until we switch source.
- Some tracked brands are rarely posted there (cama, Dante, Mr. Brown and IKARI last in 2025; OK mart in 2026-09), so they often show nothing.
- We no longer touch brand sites, so Costco's ban on bots and 萬家福's ban on reproducing site text no longer apply to us directly; coupondm's own pages state only a copyright line, and its robots.txt allows the API.
- Considered and rejected: brand sites plus GoodLife plus baibai (six parsers; Costco and 萬家福 terms conflicts; 萬家福 and Hi-Life return 403 to Workers), PTT and Dcard, brand apps' private APIs (reverse-engineering, device-bound auth, forbidden by their terms), parsing coupondm's daily roundup body (one large article, fragile headings), a vegetarian group (coupondm's vegetarian category last posted in 2023), linking each Offer to its coupondm post (it sends people away and a coupon is needed in hand at the counter), QR codes (a phone cannot scan its own screen), a Durable Object or separate D1.
