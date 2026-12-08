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

/** Singular word for ONE base unit: "kg", "litre", "piece". */
export const baseOne = (b) => (b === 'litre' ? 'litre' : b === 'piece' ? 'piece' : 'kg');

/**
 * Help text that matches how the product is counted, so a litre or piece product never shows rice / kg notes.
 * `w` is the plural word (kg / litres / pieces).
 */
export const unitHelp = (base) => {
  if (base === 'litre') {
    return {
      examples: [
        { name: 'Cooking oil', rows: ['“Litre” (1 litre inside)', '“5 litre tin” (5 litres inside)'] },
        { name: 'Oil bottles', rows: ['“Bottle 1 L” (1 litre inside)', '“Carton of 12” (12 litres inside)'] },
      ],
      looseTitle: 'Loose oil (sold by the litre)',
      loose: 'You do NOT need a row for 0.5 litre, 1.5 litres, 5 litres and so on. Keep ONE “Litre” row with the price of 1 litre. At the counter, type any amount the customer asks for, or type an amount in Rs (for example 400) and the litres are worked out for you. It is taken from your opened tins / cartons automatically.',
      packTitle: 'Closed tins, cartons and drums',
      pack: 'add one row for each size. These can only be sold as whole numbers. When you sell by the litre and the loose oil runs out, a closed tin / carton is opened for you automatically.',
      packTick: 'Tick this for tins, cartons and drums.',
    };
  }
  if (base === 'piece') {
    return {
      examples: [
        { name: 'Soft drink', rows: ['“Bottle” (1 piece inside)', '“Carton of 12” (12 pieces inside)'] },
        { name: 'Ghee / oil pouches', rows: ['“Pouch” (1 piece inside)', '“Carton of 20 pouches” (20 pieces inside)'] },
      ],
      looseTitle: 'Things counted one by one (bottles, pouches, packets, tins)',
      loose: 'Keep ONE row for a single item (“Bottle”, “Pouch”…) with the price of ONE. Type whole numbers at the counter (1, 2, 3…). When you open a carton, the pieces that are left in it are shown as “Loose (opened)” and are used first, so you always know which cartons are still closed.',
      packTitle: 'Closed cartons and boxes',
      pack: 'add one row for each carton size. A closed carton can only be sold as a whole carton. If you sell single pieces and the loose ones run out, a closed carton is opened for you automatically.',
      packTick: 'Tick this for cartons and boxes.',
    };
  }
  return {
    examples: [
      { name: 'Rice', rows: ['“kg” (1 kg inside)', '“50 kg bag” (50 kg inside)'] },
      { name: 'Sugar / flour', rows: ['“kg” (1 kg inside)', '“Bori 100 kg” (100 kg inside)'] },
    ],
    looseTitle: 'Loose things (rice, sugar, flour, pulses)',
    loose: 'You do NOT need a row for 0.5 kg, 1.5 kg, 5 kg and so on. Keep ONE “kg” row with the price of 1 kg. At the counter, type any weight the customer asks for, or type an amount in Rs (for example 400) and the weight is worked out for you. It is taken from your opened bags / bori automatically.',
    packTitle: 'Closed bags and sacks (bori)',
    pack: 'add one row for each bag size. These can only be sold as whole numbers. When you sell by the kg and the loose stock runs out, a closed bag is opened for you automatically.',
    packTick: 'Tick this for bags, sacks (bori) and boxes.',
  };
};
