// Unit rules shared by the product form, unit dialog, purchase form and POS.
// Terms: BASE UNIT = what stock is counted in (kg / litre / piece). SELLING UNIT = a way to buy or sell it
// (1 kg, 50 kg bag, bottle, carton of 12). FACTOR = how many base units one selling unit contains.
// SEALED PACK = a unit that is a physically closed bag/carton/box (it can be opened to sell its contents loose).

export const BASE_UNITS = [
  { value: 'piece', label: 'Pieces: counted one by one (bottles, packets, tins)' },
  { value: 'kg', label: 'Kilograms: sold by weight (rice, sugar, flour)' },
  { value: 'litre', label: 'Litres: liquids sold by volume (loose oil)' },
];

/** Plain names for the kinds of unit shown in drop-downs. */
export const UNIT_KIND_LABEL = {
  kg: 'kg (weight)', litre: 'litre', piece: 'piece (single item)', bottle: 'bottle', packet: 'packet',
  tin: 'tin', bag: 'bag', carton: 'carton', box: 'box',
};
export const baseWord = (b) => ({ kg: 'kg', litre: 'litres', piece: 'pieces' }[b] || b);

const ALL = {
  piece: ['piece', 'bottle', 'packet', 'tin', 'carton', 'box', 'bag'],
  kg: ['kg', 'bag', 'box', 'packet', 'tin', 'carton'],
  litre: ['litre', 'bottle', 'tin', 'carton', 'box', 'packet'],
};
export const unitTypesFor = (base) => ALL[base] || ALL.piece;

export const PACK_TYPES = ['bag', 'carton', 'box'];
/** bag / carton / box holding more than 1 base unit are sealed packs by default; the owner can override. */
export const defaultSealed = (type, factor) => PACK_TYPES.includes(type) && Number(factor) > 1;

/** The first unit of every product: 1 base unit. */
export const defaultUnitFor = (base) => ({
  kg: { label: 'kg', unitType: 'kg' },
  litre: { label: 'Litre', unitType: 'litre' },
  piece: { label: 'Piece', unitType: 'piece' },
}[base] || { label: 'Piece', unitType: 'piece' });
export const AUTO_LABELS = ['kg', 'Litre', 'Piece'];

export const baseShort = (b) => (b === 'piece' ? 'pcs' : b === 'litre' ? 'L' : b);
