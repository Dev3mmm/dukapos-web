// English / Swahili. t('English text') returns the Swahili text when the shop picked Swahili, else the same text.
const SW = {
  'Sell': 'Uza', 'Stock': 'Bidhaa', 'People': 'Watu', 'Money': 'Pesa', 'More': 'Zaidi',
  'Charge': 'Lipa', 'Complete sale': 'Maliza mauzo', 'Scan': 'Skani', 'New sale': 'Mauzo mapya',
  'Add discount': 'Weka punguzo', 'Clear': 'Futa', '+ custom item': '+ bidhaa nyingine',
  'Cart empty. Scan or tap a product.': 'Hakuna kitu bado. Skani au gusa bidhaa.',
  'Scan or type name / barcode / last digits': 'Skani au andika jina / barcode / tarakimu za mwisho',
  'Save': 'Hifadhi', 'Cancel': 'Ghairi', 'Edit': 'Hariri', 'Delete': 'Futa', 'Print': 'Chapisha', 'Share PDF': 'Tuma PDF', 'Yes': 'Ndiyo', 'No': 'Hapana',
  'Credit book': 'Madeni', 'Customers': 'Wateja', 'Waitlist': 'Orodha ya kusubiri', 'Offers': 'Matangazo', 'M-Pesa feed': 'Ujumbe wa M-Pesa',
  'Sales': 'Mauzo', 'Expenses': 'Matumizi', 'SMS outbox': 'SMS za kutuma', 'Settings': 'Mipangilio',
  '+ Add product': '+ Ongeza bidhaa', '+ Stock': '+ Ongeza stoo', 'Stock take': 'Hesabu ya stoo', 'Import CSV': 'Leta CSV', 'Export': 'Hamisha',
  'Scan to receive': 'Skani kupokea', 'All': 'Zote', 'Low': 'Zinaisha', 'Out': 'Zimeisha',
  'Got paid': 'Amelipa', 'Remind': 'Kumbusha', 'Date': 'Tarehe', '+ Customer': '+ Mteja', '+ Add to waitlist': '+ Weka kwenye orodha',
  'Tell them it is back': 'Waambie imerudi', 'Send offer': 'Tuma tangazo', 'Add expense': 'Ongeza matumizi',
  'Money in': 'Pesa zilizoingia', 'Money out': 'Pesa zilizotoka', 'Money made (profit)': 'Faida', 'Cash flow (in - out)': 'Mtiririko wa pesa',
  'Best sellers': 'Zinazouzwa zaidi', 'Download backup': 'Pakua nakala', 'Restore from backup': 'Rejesha nakala',
  'Save settings': 'Hifadhi mipangilio', 'Lock': 'Funga', 'Install app': 'Weka app', 'Open': 'Fungua',
  'Enter your PIN to start': 'Weka PIN yako kuanza', 'Sale complete': 'Mauzo yamekamilika', 'Sell anyway': 'Uza hata hivyo',
  'Add to waitlist': 'Weka kwenye orodha', 'Customer (optional, for receipt)': 'Mteja (si lazima, kwa risiti)',
  'Send receipt by SMS': 'Tuma risiti kwa SMS', 'Customer agrees to get offers and restock alerts': 'Mteja amekubali kupata matangazo na taarifa za bidhaa mpya',
  'Credit (pay later)': 'Deni (atalipa baadaye)', 'Cash': 'Pesa taslimu', 'Card': 'Kadi', 'Name': 'Jina', 'Phone': 'Simu',
  'Low stock': 'Stoo inaisha', 'Thank you for shopping with us': 'Asante kwa kununua kwetu',
  'Total owed': 'Jumla ya madeni', 'Nobody owes you. Credit sales appear here.': 'Hakuna anayekudai. Mauzo ya mkopo yataonekana hapa.',
  'Language': 'Lugha', 'Shop': 'Duka', 'Backup': 'Nakala ya akiba',
};
let lang = 'en';
export const setLang = (l) => { lang = l === 'sw' ? 'sw' : 'en'; };
export const getLang = () => lang;
export const t = (s) => (lang === 'sw' && SW[s]) || s;
