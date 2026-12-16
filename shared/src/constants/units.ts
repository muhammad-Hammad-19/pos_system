export type MeasurementCategory =
  | 'Weight'
  | 'Length'
  | 'Count'
  | 'Packaging'
  | 'Volume'
  | 'Area';

export interface UnitDefinition {
  name: string;
  category: MeasurementCategory;
  groupKey: string;
  factor: string; // Exact decimal factor relative to category canonical unit
  integer: boolean;
}

export interface UnitGroupConfig {
  category: MeasurementCategory;
  canonicalUnit: string;
  integerOnly: boolean;
  units: Array<{ name: string; factor: string }>;
}

export const UOM_GROUPS: UnitGroupConfig[] = [
  {
    category: 'Weight',
    canonicalUnit: 'Kg',
    integerOnly: false,
    units: [
      { name: 'Kg', factor: '1' },
      { name: 'Gram', factor: '0.001' },
      { name: 'Milligram', factor: '0.000001' },
      { name: 'Tonne', factor: '1000' },
      { name: 'Quintal', factor: '100' },
      { name: 'Pound', factor: '0.45359237' },
      { name: 'Ounce', factor: '0.028349523125' },
    ],
  },
  {
    category: 'Length',
    canonicalUnit: 'Meter',
    integerOnly: false,
    units: [
      { name: 'Meter', factor: '1' },
      { name: 'Centimeter', factor: '0.01' },
      { name: 'Millimeter', factor: '0.001' },
      { name: 'Inch', factor: '0.0254' },
      { name: 'Foot', factor: '0.3048' },
      { name: 'Yard', factor: '0.9144' },
      { name: 'Gaz', factor: '0.9144' },
    ],
  },
  {
    category: 'Count',
    canonicalUnit: 'Piece',
    integerOnly: true,
    units: [
      { name: 'Piece', factor: '1' },
      { name: 'Unit', factor: '1' },
      { name: 'Quantity', factor: '1' },
      { name: 'Pair', factor: '2' },
      { name: 'Dozen', factor: '12' },
      { name: 'Gross', factor: '144' },
    ],
  },
  {
    category: 'Packaging',
    canonicalUnit: 'Set',
    integerOnly: true,
    units: [
      { name: 'Set', factor: '1' },
      { name: 'Box', factor: '1' },
      { name: 'Pack', factor: '1' },
      { name: 'Carton', factor: '1' },
      { name: 'Bundle', factor: '1' },
      { name: 'Roll', factor: '1' },
      { name: 'Bag', factor: '1' },
      { name: 'Packet', factor: '1' },
      { name: 'Bottle', factor: '1' },
      { name: 'Tray', factor: '1' },
      { name: 'Crate', factor: '1' },
      { name: 'Sack', factor: '1' },
    ],
  },
  {
    category: 'Volume',
    canonicalUnit: 'Liter',
    integerOnly: false,
    units: [
      { name: 'Liter', factor: '1' },
      { name: 'Milliliter', factor: '0.001' },
    ],
  },
  {
    category: 'Area',
    canonicalUnit: 'Square Meter',
    integerOnly: false,
    units: [
      { name: 'Square Meter', factor: '1' },
      { name: 'Square Foot', factor: '0.09290304' },
    ],
  },
];

export const UOM_MAP: Record<string, UnitDefinition> = Object.fromEntries(
  UOM_GROUPS.flatMap((group) =>
    group.units.map((u) => [
      u.name,
      {
        name: u.name,
        category: group.category,
        groupKey: group.category === 'Packaging' ? `package:${u.name}` : group.category,
        factor: u.factor,
        integer: group.integerOnly,
      },
    ]),
  ),
);

export const ALL_UNITS: string[] = Object.keys(UOM_MAP);

export const PACKAGING_UNITS: string[] =
  UOM_GROUPS.find((g) => g.category === 'Packaging')?.units.map((u) => u.name) ?? [];

export const SINGLE_COUNT_UNITS = new Set<string>(['Piece', 'Unit', 'Quantity']);

export const UNIT_ALIASES: Record<string, string> = {
  kg: 'Kg',
  kilogram: 'Kg',
  kilograms: 'Kg',
  g: 'Gram',
  gm: 'Gram',
  gram: 'Gram',
  grams: 'Gram',
  mg: 'Milligram',
  milligram: 'Milligram',
  milligrams: 'Milligram',
  tonne: 'Tonne',
  tonnes: 'Tonne',
  quintal: 'Quintal',
  lb: 'Pound',
  lbs: 'Pound',
  pound: 'Pound',
  pounds: 'Pound',
  oz: 'Ounce',
  ounce: 'Ounce',
  ounces: 'Ounce',
  m: 'Meter',
  metre: 'Meter',
  meter: 'Meter',
  meters: 'Meter',
  cm: 'Centimeter',
  centimeter: 'Centimeter',
  centimetre: 'Centimeter',
  mm: 'Millimeter',
  millimeter: 'Millimeter',
  millimetre: 'Millimeter',
  in: 'Inch',
  inch: 'Inch',
  inches: 'Inch',
  ft: 'Foot',
  foot: 'Foot',
  feet: 'Foot',
  yd: 'Yard',
  yard: 'Yard',
  yards: 'Yard',
  gaz: 'Gaz',
  pc: 'Piece',
  pcs: 'Piece',
  piece: 'Piece',
  pieces: 'Piece',
  unit: 'Unit',
  units: 'Unit',
  qty: 'Quantity',
  quantity: 'Quantity',
  pair: 'Pair',
  pairs: 'Pair',
  doz: 'Dozen',
  dozen: 'Dozen',
  gross: 'Gross',
  l: 'Liter',
  ltr: 'Liter',
  liter: 'Liter',
  litre: 'Liter',
  liters: 'Liter',
  ml: 'Milliliter',
  milliliter: 'Milliliter',
  millilitre: 'Milliliter',
  m2: 'Square Meter',
  'm²': 'Square Meter',
  sqm: 'Square Meter',
  'square meter': 'Square Meter',
  'square metre': 'Square Meter',
  ft2: 'Square Foot',
  'ft²': 'Square Foot',
  sqft: 'Square Foot',
  'square foot': 'Square Foot',
  'square feet': 'Square Foot',
};

export const BULK_IMPORT_HEADERS = [
  'Product name',
  'Product name (Urdu)',
  'Category',
  'Stock unit',
  'Opening quantity',
  'Minimum stock',
  'Purchase reference cost',
  'Wholesale price',
  'Retail price',
] as const;

export const BULK_SAMPLE_ROWS: Record<MeasurementCategory, readonly string[]> = {
  Weight: ['Iron Karahi', 'لوہے کی کڑاہی', 'Metal utensils', 'Kg', '10.111', '2', '500', '750', '950'],
  Length: ['Steel Mesh', 'اسٹیل کی جالی', 'Accessories', 'Meter', '5.250', '1', '300', '450', '600'],
  Count: ['Steel Spoon', 'اسٹیل کا چمچ', 'Metal utensils', 'Piece', '20', '5', '80', '120', '150'],
  Packaging: ['Cookware Set', 'برتنوں کا سیٹ', 'Cookware', 'Set', '5', '1', '1500', '2000', '2500'],
  Volume: ['Cleaning Liquid', 'صفائی کا محلول', 'Cleaning supplies', 'Liter', '4.750', '1', '150', '220', '300'],
  Area: ['Metal Sheet', 'دھات کی چادر', 'Metal sheets', 'Square Foot', '12.500', '2', '200', '300', '400'],
};
