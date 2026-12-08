# Bags, cartons and loose stock: a guide for the shopkeeper

You never calculate conversions. You pick a product, pick how you are buying or selling it (bag, carton, kg, bottle), type how many. The software does the rest.

## The few words you will see

| On screen | What it means | Example |
|---|---|---|
| **How is this product counted?** | The smallest thing you count stock in. Chosen once. | Rice: kilograms. Soft drink: pieces. Oil: litres. |
| **Ways you buy and sell it** | Every way you buy or sell the product. The same list is used for buying and selling. | kg, 50 kg bag, bottle, carton of 12 |
| **How many kg/pieces inside ONE?** | What is inside one bag/carton. | kg = 1, bag = 50; bottle = 1, carton = 12 |
| **Unopened** | A closed bag/carton nobody has opened. | 9 bags unopened |
| **Loose (opened)** | What is left from opened bags/cartons. | 45 kg loose |
| **Delivery** | One purchase of a product. Cost and expiry are kept per delivery. | The 10 bags bought on Monday |

**Total stock = unopened bags/cartons + loose stock.** Opening a bag never changes the total.

**The two rules:**
1. A **full bag/carton** is only sold from **unopened** ones. Loose rice can never be sold at the bag price.
2. **kg / bottles** are sold from **loose** stock first. When loose runs out, the counter opens a bag/carton for you.

---

## 1. Add rice

1. Left menu: **Products**. Click **New product**.
2. **Product name:** `Rice`.
3. **How is this product counted?** Choose **Kilograms: sold by weight**.
4. Under **Ways you buy and sell it**, the first row is already `kg`. Check it says `1 kg = 1 kg`.
   - **Selling price (retail):** price of ONE kg, e.g. 120. **Selling price (wholesale):** e.g. 100.
   - Tick **Show this first at the counter**.
5. Click **Add another way**. In the new row:
   - **Name:** `50 kg bag`
   - **What kind is it?** `bag`
   - **How many kg inside ONE?** `50`
   - **Selling price (retail):** price of a whole bag, e.g. 5500. **Wholesale:** 5000.
   - **It is a closed bag / carton that I can open** is ticked for you. Leave it ticked.
   - The green line shows `1 50 kg bag = 50 kg`. Check it.
6. Click **Create product**.

A 25 kg lentil bag: type 25 inside ONE. A 10 kg flour bag: 10.

## 2. Add a bottled product

1. **Products → New product.** Name: `Soft Drink 1.5 L`.
2. **How is this product counted?** **Pieces: counted one by one.**
3. First row: **Name** `Bottle 1.5 L`, kind `bottle`, **How many pieces inside ONE?** `1`, retail 180, wholesale 160, tick **Show this first at the counter**.
4. **Add another way:** **Name** `Carton of 12 x 1.5 L`, kind `carton`, **How many pieces inside ONE?** `12`, retail 2000, wholesale 1900. The "closed bag / carton" box stays ticked.
5. **Create product.**

A carton of 6 oil bottles: type 6. Put the bottle size in the name. For liquids sold by the litre, choose **Litres**, add `Litre` (1 inside) and `Tin 5 L` (kind tin, 5 inside, tick the closed-pack box).

Later you can change a name, price or the closed-pack tick: open the product and click the pencil. "How is this product counted?" is locked once the product has stock.

## 3. Record purchases

Left menu **Purchases → New purchase**. Choose the vendor. Search the product and click it. For each line:
- **Bought in:** the unit you really bought (e.g. 50 kg bag).
- **How many:** the number you bought.
- **Cost of ONE:** the price of ONE of that unit.

A grey line under the product shows exactly what it adds to stock.

| You buy | Bought in | How many | Cost of ONE | Stock after (rice, starting at 0) |
|---|---|---|---|---|
| 5 bags of rice | 50 kg bag | 5 | 5000 | 250 kg: **5 unopened bags**, 0 loose |
| 20 kg loose rice | kg | 20 | 100 | **5 unopened bags + 20 kg loose = 270 kg** |
| 10 cartons of soft drink | Carton of 12 x 1.5 L | 10 | 1800 | 120 bottles: **10 unopened cartons**, 0 loose |
| 15 single bottles | Bottle 1.5 L | 15 | 150 | **10 unopened cartons + 15 loose = 135 bottles** |

Bags and cartons must be whole numbers (not 2.5 bags). Buy the half bag as 25 kg. Click **Save purchase**.

## 4. Add stock that is already in the shop

1. **Products →** click the product → **Add stock already in shop**.
2. First line: **Counted in** `50 kg bag (unopened)`, **How many?** `3`, **What did ONE 50 kg bag cost you?** `5000`. The screen says `This adds 150 kg to stock (3 50 kg bag unopened).`
3. Click **Add another line** for a bag that is already open: **Counted in** `kg (loose)`, **How many?** `20`, **What did ONE kg cost you?** `100`.
4. If the product has an expiry date, type it. Click **Add stock**.

Result: 3 unopened bags + 20 kg loose = **170 kg**.

Stock recorded before this update shows as **Older stock**: nobody knows how much of it is unopened, so it is shown separately. It can still be sold by the bag or by the kg.

## 5. Open a bag or carton

1. **Products →** click **Rice**. (The button only appears when unopened bags exist.)
2. Click **Open a bag / carton**.
3. Type **how many** you are opening (e.g. `1`). The screen shows: `Unopened 50 kg bag will go from 10 to 9. Loose kg goes up by 50. Total stock stays the same.`
4. Click **Open 1**.

| | Unopened | Loose | Total |
|---|---|---|---|
| Before | 10 bags | 0 kg | 500 kg |
| After opening 1 | **9 bags** | **50 kg** | 500 kg |

Cartons work the same: 10 cartons of 12 → open 1 → 9 unopened + 12 loose = 120 bottles.

You do not have to open anything before selling loose. The counter does it for you.

## 6. Sell complete bags or cartons (Point of sale)

1. **Point of sale.** Search `Rice`, click it.
2. In the line, open **Sell by** and choose `50 kg bag`. The price changes to the bag price.
3. Under **How many** type `2` (whole number).
4. Click **Charge** (or press F9).

Rice with 9 unopened + 45 kg loose (495 kg): sell 1 bag → **8 unopened, 45 loose, 445 kg**.

If you ask for more bags than you have unopened, the line says `Only 8 unopened 50 kg bag left. For more, sell by kg instead.` and Charge is blocked.

## 7. Sell individual products

Same screen. Choose **kg** (or **Bottle**) under **Sell by** and type how many. Decimals are fine for kg.

| Sale | Before (unopened / loose / total) | After |
|---|---|---|
| 5 kg rice | 9 / 50 kg / 500 | **9 / 45 kg / 495** |
| 2.5 kg rice | 8 / 45 / 445 | **8 / 42.5 / 442.5** |
| 60 kg rice, only 42.5 loose | 8 / 42.5 / 442.5 | **7 / 32.5 / 382.5** (a bag was opened for you: 42.5 + 17.5 from the opened bag) |
| 3 bottles | 9 cartons / 7 bottles / 115 | **9 / 4 / 112** |
| 1 carton of soft drink | 9 / 7 / 115 | **8 / 7 / 103** |

When a bag will be opened for you, the line says `A bag/carton will be opened for you automatically`.

## 8. Check inventory

- **Products** list: total per product.
- **Products → click a product:** four cards at the top.
  - **Total in stock**
  - **Unopened bags / cartons**: e.g. `7 × 50 kg bag`
  - **Loose (opened)**: e.g. `32.5 kg`
  - **Stock value (what it cost you)**
  - Below the cards: `Unopened 7 × 50 kg bag (350 kg) · Loose (opened) 32.5 kg · Total 382.5 kg`
- **Ways you buy and sell it** table: **Unopened in stock** per bag/carton.
- **Deliveries in stock** table: each delivery's **Unopened**, **Loose (opened)**, **Total**, cost and expiry date.
- **Reports → Stock check** must always be empty. If a row appears, ask whoever looks after your software.

## 9. Pay a vendor, and what an "advance" is

An **advance** is money you give a vendor *before* a bill exists, or *more* than a bill needs. The vendor is holding it for you.

On a vendor's page you will see three numbers:

- **Unpaid bills:** what is still due on open bills.
- **Advance held:** money you already paid that is not tied to any bill.
- **You owe vendor:** the real total. It is unpaid bills minus advance.

Example: bills of 10,000 and an advance of 3,000 means you owe **7,000**.

- **Pay vendor → Pay specific bills:** the money goes to those bills.
- **Pay vendor → Advance (no bill):** the money is kept as an advance. Add a note saying what it is for. The total you owe drops right away.
- **Unpaid bills tab → Pay selected bills from advance:** uses the advance to mark bills paid. Your total owed does **not** drop again, because it already dropped when you paid the advance. Only the bill's status changes.
- **Receive from vendor:** the vendor gives an unused advance back to you.

## Corrections

- **Damaged carton (12 bottles):** Product → **Correct stock** → pick the delivery → **Add or remove (piece)** `-12`, **Add or remove unopened bags/cartons** `-1`, **Why are you correcting it?** `damaged`. (A minus sign removes.)
- **Spilled 2 kg:** **Add or remove (kg)** `-2`, reason `spilled`. If there is not enough loose, it says `Open a bag/carton first`.
- **Customer returns a bag:** Sale returns, choose the sale and the bag. It goes back as an **unopened** bag. A returned kg goes back as **loose** kg.
- **Cancel (void) a sale:** quantities come back. If the sale had opened a bag, that bag stays open (it is physically open); the kg come back as loose.
- **Return to vendor:** Purchase returns. Cartons leave from unopened cartons; loose bottles leave from loose (opening a carton if needed).
