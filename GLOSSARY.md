# Split

A group expense-splitting app for everyday gatherings and trips, used mainly through LINE and Chrome.

## Language

**小芽**:
The product name ("小芽" in zh-TW, "Sprout" in English) and its sprout mascot, who speaks in a friendly voice in notifications and empty states across daily cheap flights, store Offers and group expense splitting.
_Avoid_: 小芽分帳, Sprout Split, 一起分, Bot (when meaning the mascot)

**Group**:
A set of people who share expenses.
_Avoid_: Room, team, party

**Group avatar**:
The visual glyph representing a Group, displaying its first character or emoji on a deterministic pastel palette with spring motion feedback.
_Avoid_: Group icon, group logo

**Member stack**:
The overlapping pictures of a Group's first four Members on a Group card, with the number of everyone else in a "+N" chip. It gives way to the Balance beside it, which is never squeezed.
_Avoid_: Avatar row, member faces

**Running Tab**:
A Group with no itinerary, used for ongoing everyday splitting.
_Avoid_: Casual group, daily group

**Trip**:
A Group with the travel module on: dated itinerary stops, and an optional default Expense currency for travel spending.
_Avoid_: Journey, tour

**Stop**:
One planned place or activity on one day of a Trip, with a time range, category, text location and note; an Expense may link to it.
_Avoid_: Itinerary item, activity, waypoint

**Daily Flights**:
The daily board (`每日航班` / `/flights`) of round-trip fares departing Taiwan (`TPE`, `KHH`; not `TSA`), accessible both signed in and signed out, refreshed every day from Google Explore prices and linked to Trip.com for booking. Round trips only: no one-way fares.
_Avoid_: Flight Radar, Price Watch, Trip module

**City Card**:
One collapsed row on the Daily Flights board per destination city, summarising that city's cheapest fare and expandable to its fares.
_Avoid_: Fare card, destination tile

**Nonstop Fare**:
The cheapest nonstop round trip from `TPE` to a long-haul city (North America, Europe, Oceania), shown as a second line on its City Card only when it costs at most 20% more than the card's cheapest fare; tapping it opens Trip.com on its own dates, filtered to nonstop flights. Its Deal Signal uses the same Baseline and formula as any other fare.
_Avoid_: Direct flight price, non-stop line

**Route**:
One origin airport (`TPE` or `KHH`) × destination airport combination on the Daily Flights board; a Route may carry several fares on different dates, and board coverage is counted in destination cities (one City Card each), not airports.
_Avoid_: Flight line, itinerary

**Curated Destination**:
An airport in the hand-maintained catalog (~160 major travel airports across Asia, Europe, North America, Oceania including Guam, Palau and Saipan, and the Middle East) with verified localized city names, country flags, and IANA timezones; unlisted minor airports are filtered out.
_Avoid_: Open airport list, destination whitelist, global airport dump

**Flight Region**:
One of the destination areas in the Daily Flights filter: `日本`, `韓國`, `中港澳`, `東南亞`, `歐洲`, `美加`, `大洋洲` (Australia, New Zealand, Guam, Palau and Saipan), `中東` (Turkey, the Emirates, Qatar, Egypt and Jordan). Exactly one can be chosen, or none for all; each shows its fare count. There are no top-level tabs, and no separate country or city filter.
_Avoid_: Continent tab, region pill, sub-region, region tab, `紐澳` (renamed `大洋洲`)

**Baseline**:
The Route's typical price range from Google Flights (`typical_price_range`: `typicalLowTwd` and `typicalHighTwd`), cached per origin and destination for 30 days, and always read on travel dates outside major holidays so the range reflects an ordinary trip. A fare is compared against the low end. Missing a Route's own range, it falls back to the same destination from `TPE`; with neither, the fare has no Baseline and no Deal Signal.
_Avoid_: Market price, normal price, reference price, median

**Deal Signal**:
How far a fare sits below its Baseline's typical low price, `Math.round((typicalLowTwd - priceTwd) / typicalLowTwd * 100)`, never below 0. A fare inside or above the typical range has no discount. Domain tier is `steal` (discount >= 30%, a solid green pill with a green flame), `below_market` (15-29%, plain green text) or `normal` (under 15%, nothing shown). Shown to users as `省 X%` / `Save X%`. A fare with no Baseline shows no Deal Signal at all (never a guessed one). Every fare is admitted to the board whatever its Deal Signal; the discount only decorates it. The board carries no footnote explaining it.
_Avoid_: Strong Buy, Price Score, Price drop / 降幅 (it is not a change versus an earlier price), Good Deal (there is no deal-only admission gate)

**Offers**:
The board (`好康` / `Offers`) of store promotions currently running in Taiwan, open to everyone whether signed in or not. It replaces the former personal spending statistics page; there are no favourites, reminders or user submissions. Only Offers still valid today are shown, newest start first; one ending within 3 days carries an Ending Soon label. It refreshes every morning at 06:00 Taipei and shows its last update date.
_Avoid_: Coupons / 優惠券 (most entries carry no code or barcode), Deals (clashes with Deal Signal), Stats / 統計

**Offer**:
One store promotion on the Offers board: a brand, a title, a validity period and its coupon image (the coupon itself, barcode included, or the promotion's poster). Opening an Offer shows its image full screen so it can be shown at the counter; an Offer never links out of 小芽. Titles stay in the source's Chinese in every Language; brand names follow the Language.
_Avoid_: Coupon, deal, promo post

**Today's Offer**:
The one Offer (`今日好康` / `Today's offer`) shown on the signed-in Home below the Group list: an Ending Soon Offer if there is one, otherwise the newest. It leads to the Offers board. The landing page instead shows the newest Offer from each Offer Category.
_Avoid_: Offer peek, featured deal, banner

**Ending Soon**:
The label (`快結束` / `Ending soon`) on an Offer whose validity ends within 3 days, today included. It takes the place of the Offer's date range and carries the end date (`快結束 · 12/1`); on the last day it reads `今天結束` / `Ends today`.
_Avoid_: Expiring, last chance, countdown

**Offer Category**:
One of the Offers filter groups: `便利商店` (7-Eleven, FamilyMart, Hi-Life, OK mart), `量販店` (萬家福, Costco, a.mart, 大全聯), `超市` (PX Mart, 樂家康), `咖啡廳` (Starbucks, 85°C, Louisa, cama, Mr. Brown, Dante, IKARI). Exactly one can be chosen, or none for all; each shows its Offer count. There is no brand filter and no vegetarian group. A hypermarket or supermarket flyer (Costco included) is one Offer per campaign.
_Avoid_: Store type, brand tab, Carrefour / 家樂福 (now 萬家福), RT-Mart / 大潤發 (now 大全聯)

**Today's BOGO**:
The red `今天買一送一` / `BOGO today` filter, first in the Offers filter row: every buy-one-get-one Offer valid today, from any brand, including restaurants, tea shops and delivery apps outside the Offer Categories. Those outside Offers appear only here, never under `全部`.
_Avoid_: BOGO zone, 買一送一專區, 1+1 deals

**User**:
One real person, who may sign in through more than one Identity.
_Avoid_: Account, member (when meaning the person outside a Group)

**Identity**:
One way a User proves who they are, such as a Google sign-in or a LINE sign-in.
_Avoid_: Login, provider account

**Session**:
One browser or device being signed in as a User, remembering which Identity it signed in with. Signing in elsewhere, by LINE or Google, never changes it, so both can be signed in at once.
_Avoid_: Login (that is an Identity), account

**Linked account**:
An Identity attached to a User; Settings lists LINE and Google and shows which are linked. Only a Google one carries an email, shown on the Profile card.
_Avoid_: Binding, connection

**Profile source**:
The User's first Identity; its name and picture are the ones shown everywhere, and only its sign-in refreshes them.
_Avoid_: Main account, primary login

**Profile card**:
The card at the top of Settings: the Profile source's name and picture (as in Groups), a tag for how this Session signed in (LINE or Google), and, in a Google Session, the Google email as a small line.
_Avoid_: Header, avatar row

**Link code**:
A short-lived, single-use code a signed-in User gets inside LINE so that a Google sign-in in an outside browser joins that same User instead of creating a new one.
_Avoid_: Pairing code, invite code (an Invite brings someone into a Group)

**Merge**:
Folding a second User into the signed-in one, when the Identity being linked already belongs to that second User. The signed-in User keeps its settings and Profile source and takes over the other's Identities and Groups; in a Group both belonged to, their two Members become one, and no other Member's Balance changes. The other User is deleted, and a Merge cannot be undone.
_Avoid_: Account merge, combine, link (linking attaches an Identity no User has yet)

**Google errand**:
One trip to Google and back, to sign in, to link Google to the signed-in User, or to use a Link code. Inside LINE, which Google refuses, it begins by opening the phone's outside browser.
_Avoid_: Google flow, OAuth redirect, Google login (that is the Identity)

**Member**:
A User's place inside one Group.
_Avoid_: Participant, attendee

**Expense**:
One payment made by one or more Members on behalf of the Group, split among Members.
_Avoid_: Bill, transaction, spending

**Split method**:
The rule that divides an Expense among Members: equal, exact amount, or shares.
_Avoid_: Split type, division mode, percentage split

**Share**:
A whole-number weight (1 to 99) that sets one Member's portion of an Expense under the shares Split method.
_Avoid_: Portion, point

**Expense currency**:
The currency an Expense was actually paid in, chosen per Expense.
_Avoid_: Local currency, foreign currency

**Settlement currency**:
The one currency a Group uses to total debts and settle up, chosen when the Group is created and fixed once its first Expense exists.
_Avoid_: Base currency, home currency

**Preferred currency**:
The one currency a User picks in settings; the Home total is shown in it, and a new Group starts with it as its Settlement currency.
_Avoid_: Display currency, default currency

**Home total**:
The User's pending Balances from every Group as one amount in the Preferred currency, other currencies converted at the latest reference rate; a reading aid that is never settled.
_Avoid_: Net worth, grand total

**Language**:
The language a User picks in settings; the whole app is drawn in it. Data the server keeps in Chinese (categories, the labels of deleted or removed Members) is translated when shown, never rewritten.
_Avoid_: Locale, translation

**Exchange rate**:
The reference rate, saved with an Expense, that converts its Expense currency into the Settlement currency.
_Avoid_: FX rate, conversion rate

**Settlement**:
One payment from one Member to another that shifts Balances toward zero once the payer, the receiver, or an Admin confirms it; it can be partial, and can be undone.
_Avoid_: Payoff, clearing, transfer

**Balance**:
What a Member is owed (positive) or owes (negative) in a Group, in the Settlement currency, after all Expenses and Settlements.
_Avoid_: Net, debt total

**Payment plan**:
The suggested set of Settlements that would bring every Balance to zero, computed on the device and never trusted by the server.
_Avoid_: Settlement plan, debt graph

**Invite**:
A time-limited, unguessable link that lets a signed-in person join a Group. Members can share it through LINE, as a QR Code, or by copying the link.
_Avoid_: Invitation code, share link

**LINE chat**:
A conversation in LINE, including a group chat, where a Member can share an Invite, an Expense, or the Group's Payment plan. Sharing there does not link the LINE chat to a Group.
_Avoid_: Group (when referring to the LINE conversation)

**Admin**:
A Member who manages a Group: its Invite, its Members and its deletion. A Group always has at least one.
_Avoid_: Owner, host, moderator

**Former Member**:
A person who left or was removed from a Group at a zero balance, kept by name in the Group's past Expenses.
_Avoid_: Ex-member, deleted user

**Rich Menu**:
The fixed six-button menu at the bottom of the 小芽 LINE chat that opens the app's main screens.
_Avoid_: Bot menu, quick menu

**Nickname**:
The name a Member chooses to be shown by in one Group, defaulting to their LINE or Google name.
_Avoid_: Alias, display name (when meaning the per-Group name)

**Placeholder Member**:
A Member profile created before the person has joined, with no account, that can be claimed later through an Invite. It starts with a numbered name that any Member can change or remove until it is claimed.
_Avoid_: Virtual member, guest, dummy
