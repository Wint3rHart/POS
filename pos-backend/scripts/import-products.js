'use strict';
// Usage (from the backend root; needs: npm install exceljs)
//   node scripts/import-products.js client.xlsx            check only, writes nothing
//   node scripts/import-products.js client.xlsx --commit   import
const path = require('path');
const ExcelJS = require('exceljs');
const root = path.resolve(__dirname, '..', 'src');
const { pool, query } = require(path.join(root, 'config/db'));
const svc = require(path.join(root, 'modules/products/services/products.service'));
const v = require(path.join(root, 'modules/products/validators/products.validator'));

const [file, flag] = process.argv.slice(2);
const commit = flag === '--commit';
const PACKS = ['bag', 'carton', 'box', 'packet', 'tin', 'bottle'];
const SEALED = ['bag', 'carton', 'box'];
const low = (s) => String(s).toLowerCase();

const raw = (cell) => {
  let x = cell.value;
  if (x && typeof x === 'object' && !(x instanceof Date)) {
    if (x.richText) x = x.richText.map((t) => t.text).join('');
    else x = x.result !== undefined ? x.result : x.text;
  }
  if (typeof x === 'string') x = x.trim();
  return x === '' || x === null ? undefined : x;
};
const text = (x) => (x === undefined ? undefined : String(x));
const num = (x, name, errs) => {
  if (x === undefined) return undefined;
  const n = Number(String(x).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) errs.push(`${name}: "${x}" is not a valid number`);
  return n;
};
const date = (x, errs) => {
  if (x === undefined) return undefined;
  if (x instanceof Date) return x.toISOString().slice(0, 10);
  const m = String(x).match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    const s = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const d = new Date(`${s}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().startsWith(s)) return s;
  }
  errs.push(`Expiry Date: "${x}" must be DD-MM-YYYY`);
  return undefined;
};

const makePack = (type, qty, retail, wholesale, barcode, base, errs) => {
  const t = low(type || '');
  if (!PACKS.includes(t)) errs.push(`Pack Type "${type || ''}" is missing or not in the list`);
  if (!(qty > 0)) errs.push('Qty inside 1 Pack is required');
  if (retail === undefined) errs.push('Pack Retail Price is required');
  const name = t.charAt(0).toUpperCase() + t.slice(1);
  return {
    label: `${name} ${qty} ${base === 'piece' ? 'pcs' : base}`, unitType: t, factorToBase: qty,
    barcode, retailPrice: retail, wholesalePrice: wholesale ?? retail, isDefault: false,
  };
};

async function read() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ps = wb.getWorksheet('Products');
  const xs = wb.getWorksheet('Extra Sizes');
  if (!ps || !xs) throw new Error('Sheets "Products" and "Extra Sizes" are required');
  if (!String(raw(ps.getCell('B1'))).startsWith('Product Name') || !String(raw(ps.getCell('U1'))).startsWith('Expiry')) {
    throw new Error('Columns were changed; use the original template layout');
  }
  const items = [];
  const byName = new Map();
  const errors = [];

  ps.eachRow((row, r) => {
    if (r === 1) return;
    const c = {};
    for (const k of 'BCDEFGHIJKLMNOPQRSTU') c[k] = raw(row.getCell(k));
    if (Object.values(c).every((x) => x === undefined)) return;
    const errs = [];
    const base = low(c.F || '');
    const retail = num(c.G, 'Retail Price', errs);
    const wholesale = num(c.H, 'Wholesale Price', errs);
    if (retail === undefined) errs.push('Retail Price is required');
    const units = [{
      label: base === 'piece' ? 'Piece' : `1 ${base}`, unitType: base, factorToBase: 1,
      barcode: text(c.I), retailPrice: retail, wholesalePrice: wholesale ?? retail, isDefault: true,
    }];
    let pack;
    if ([c.J, c.K, c.L, c.M, c.N, c.Q].some((x) => x !== undefined)) {
      pack = makePack(c.J, num(c.K, 'Qty inside 1 Pack', errs), num(c.L, 'Pack Retail Price', errs),
        num(c.M, 'Pack Wholesale Price', errs), text(c.N), base, errs);
      units.push(pack);
    }
    const expiry = date(c.U, errs);
    const stock = [];
    const addStock = (qty, cost, unit, what) => {
      if (!qty) return;
      if (cost === undefined) errs.push(`${what}: cost is required`);
      stock.push({ unit, qty, unitCost: cost, expiryDate: expiry });
    };
    const packs = num(c.Q, 'Full Packs', errs);
    addStock(packs, num(c.R, 'Cost of 1 Pack', errs), pack, 'Full Packs');
    addStock(num(c.S, 'Loose Qty', errs), num(c.T, 'Loose cost', errs), units[0], 'Loose Qty');
    if (packs && pack && SEALED.includes(pack.unitType) && pack.factorToBase > 1 && !Number.isInteger(packs)) {
      errs.push('Full Packs must be a whole number');
    }
    const trackExpiry = low(c.O || '') === 'yes';
    if (trackExpiry && stock.length && !expiry) errs.push('Expiry Date is required');

    const item = {
      row: `Products row ${r}`, errs, stock, category: text(c.D),
      body: {
        name: text(c.B), nameLocal: text(c.C), sku: text(c.E), baseUnit: base, trackExpiry,
        reorderLevel: num(c.P, 'Low Stock Alert', errs) ?? 0, units,
      },
    };
    items.push(item);
    if (c.B !== undefined) {
      if (byName.has(low(c.B))) errs.push('Product Name is used twice');
      byName.set(low(c.B), item);
    }
  });

  xs.eachRow((row, r) => {
    if (r === 1) return;
    const [name, type, qty, retail, wholesale, barcode] = [1, 2, 3, 4, 5, 6].map((i) => raw(row.getCell(i)));
    if ([name, type, qty, retail, wholesale, barcode].every((x) => x === undefined)) return;
    const item = byName.get(low(name || ''));
    if (!item) return errors.push(`Extra Sizes row ${r}: product "${name || ''}" is not in the Products sheet`);
    const errs = item.errs;
    item.body.units.push(makePack(type, num(qty, 'Qty', errs), num(retail, 'Retail', errs),
      num(wholesale, 'Wholesale', errs), text(barcode), item.body.baseUnit, errs));
  });

  return { items, errors };
}

async function check({ items, errors }) {
  const dbNames = new Set((await query('SELECT lower(name) n FROM products WHERE deleted_at IS NULL')).rows.map((x) => x.n));
  const dbSkus = new Set((await query('SELECT sku FROM products WHERE deleted_at IS NULL AND sku IS NOT NULL')).rows.map((x) => x.sku));
  const barcodes = new Set((await query('SELECT barcode FROM product_units WHERE deleted_at IS NULL AND barcode IS NOT NULL')).rows.map((x) => x.barcode));
  const today = (await query("SELECT to_char(fn_shop_date(now()), 'YYYY-MM-DD') d")).rows[0].d;
  const todo = [];
  for (const it of items) {
    const { body, errs } = it;
    if (body.name && dbNames.has(low(body.name))) { console.log(`${it.row}: "${body.name}" already in database, skipped`); continue; }
    const parsed = v.createProductSchema.safeParse({ body });
    if (!parsed.success) errs.push(...parsed.error.issues.map((i) => `${i.path.slice(1).join('.')}: ${i.message}`));
    if (body.sku) { if (dbSkus.has(body.sku)) errs.push(`Item Code ${body.sku} is already used`); dbSkus.add(body.sku); }
    const labels = new Set();
    for (const u of body.units) {
      if (labels.has(low(u.label))) errs.push(`Pack size "${u.label}" is entered twice`);
      labels.add(low(u.label));
      if (!u.barcode) continue;
      if (barcodes.has(u.barcode)) errs.push(`Barcode ${u.barcode} is already used`);
      barcodes.add(u.barcode);
    }
    if (it.stock.some((s) => s.expiryDate && s.expiryDate < today)) errs.push('Expiry Date has already passed');
    if (it.stock.some((s) => s.qty < 0.001)) errs.push('Stock quantity is too small');
    errs.forEach((e) => errors.push(`${it.row} (${body.name || 'no name'}): ${e}`));
    todo.push(it);
  }
  return todo;
}

async function main() {
  if (!file) throw new Error('Usage: node scripts/import-products.js <file.xlsx> [--commit]');
  const data = await read();
  const todo = await check(data);
  if (data.errors.length) {
    console.error(data.errors.join('\n'));
    throw new Error(`${data.errors.length} problem(s). Nothing was imported.`);
  }
  console.log(`${todo.length} product(s) ready.`);
  if (!commit) return console.log('Check only. Add --commit to import.');

  const user = (await query('SELECT id FROM users WHERE lower(username) = lower($1)', [process.env.ADMIN_USERNAME || ''])).rows[0];
  if (!user) throw new Error('ADMIN_USERNAME in .env does not match a user (needed to record opening stock)');

  const cats = new Map((await svc.listCategories()).map((c) => [low(c.name), c.id]));
  let done = 0;
  for (const it of todo) {
    try {
      if (it.category && !cats.has(low(it.category))) {
        cats.set(low(it.category), (await svc.createCategory({ name: it.category })).id);
      }
      const body = v.createProductSchema.parse({ body: it.body }).body;
      if (it.category) body.categoryId = cats.get(low(it.category));
      const prod = await svc.createProduct(body);
      if (it.stock.length) {
        const entries = it.stock.map((s) => ({
          productUnitId: prod.units.find((u) => u.label === s.unit.label).id,
          qty: s.qty, unitCost: s.unitCost, expiryDate: s.expiryDate,
        }));
        try {
          await svc.openingStockBulk(prod.id, { entries }, user.id);
        } catch (e) {
          throw new Error(`product saved but STOCK NOT added (add it in the app): ${e.message}`);
        }
      }
      done += 1;
    } catch (e) {
      console.error(`${it.row} (${it.body.name}): ${e.message}`);
      process.exitCode = 1;
    }
  }
  console.log(`Imported ${done} of ${todo.length}.`);
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => pool.end());
