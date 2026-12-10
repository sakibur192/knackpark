// Storefront translations. Each store chooses English, Bangla or both (with a switcher).
const D = {
  en: {
    search: 'Search products…', all_products: 'All products', track_order: 'Track order', account: 'Account', my_account: 'My account', cart: 'Cart', home: 'Home', shop: 'Shop',
    shop_now: 'Shop now', order_whatsapp: 'Order on WhatsApp', shop_by_category: 'Shop by category', view_all: 'View all →', see_more: 'See more →',
    flash_sale: '⚡ Flash sale', best_picks: 'Best picks for you', new_arrivals: 'New arrivals', customers_say: 'What customers say',
    fast_delivery: 'Fast delivery', all_bd: 'All over Bangladesh', cod: 'Cash on delivery', pay_on_receive: 'Pay when you receive', easy_return: 'Easy return', if_damaged: 'If damaged or wrong',
    secure: 'Secure shopping', data_safe: 'Your data is protected', add_to_cart: 'Add to cart', added: '✓ Added', sold_out: 'Sold out', out_of_stock: 'Out of stock', preorder: 'Pre-order',
    only_left: 'Only {n} left!', categories: 'Categories', price: 'Price', min: 'Min', max: 'Max', in_stock_only: 'In stock only', apply: 'Apply',
    newest: 'Newest', best_selling: 'Best selling', price_low: 'Price: low to high', price_high: 'Price: high to low', name: 'Name', no_products: 'No products found', try_another: 'Try another search or category.',
    reviews: 'reviews', save: 'Save', flash_ends: '⚡ Flash sale ends in', in_stock: '✓ In stock', hurry_left: '🔥 Hurry, only {n} left in stock!', available_preorder: 'Available for pre-order',
    choose_option: 'Choose option', quantity: 'Quantity', buy_now: 'Buy now', chat_messenger: 'Chat on Messenger', delivery: 'Delivery', inside: 'inside', outside: 'outside', free_above: 'Free above',
    cod_available: '💵 Cash on delivery available', share: 'Share', copy_link: 'Copy link', copied: 'Copied!', product_details: 'Product details', no_description: 'No description yet.',
    customer_reviews: 'Customer reviews', write_review: 'Write a review', your_name: 'Your name', how_product: 'How was the product?', submit_review: 'Submit review',
    you_may_like: 'You may also like', recently_viewed: 'Recently viewed', your_cart: 'Your cart', cart_empty: 'Your cart is empty', start_shopping: 'Start shopping', remove: 'Remove',
    order_summary: 'Order summary', subtotal: 'Subtotal', calc_at_checkout: 'Calculated at checkout', coupon_code: 'Coupon code', checkout: 'Checkout', checkout_btn: 'Checkout →', continue_shopping: 'Continue shopping',
    delivery_info: 'Delivery information', full_name: 'Full name', mobile: 'Mobile number', send_code: 'Send code', verify: 'Verify', code_placeholder: '4-digit code', otp_hint: 'We will send a code to confirm your number.',
    full_address: 'Full address', address_ph: 'House, road, area, thana, district', delivery_area: 'Delivery area', inside_city: 'Inside {c}', outside_city: 'Outside {c}', email_opt: 'Email (optional)',
    note_opt: 'Order note (optional)', note_ph: 'Size, color, delivery time…', ref_opt: 'Referral code (optional)', payment_method: 'Payment method', send_to: 'send to',
    advance_note: 'For cash on delivery, please pay the delivery charge in advance by bKash/Nagad ({n}) and enter the TrxID below.', trx: 'Transaction ID (TrxID)',
    your_order: 'Your order', discount: 'Discount', total: 'Total', confirm_order: 'Confirm order', safe_note: '🔒 Your information is safe. We call to confirm every order.', have_coupon: 'Have a coupon?',
    free: 'Free', thank_you: 'Thank you, {n}!', order_placed: 'Your order {o} has been placed. We will call {p} to confirm.', placed: 'Placed', confirmed: 'Confirmed', shipped: 'Shipped', delivered: 'Delivered',
    payment: 'Payment', address: 'Address', track_your_order: 'Track your order', order_number: 'Order number', track: 'Track', no_order: 'No order found with this number and phone.',
    order_was: 'This order was {s}.', courier: 'Courier', tracking: 'Tracking', open_tracking: 'Open courier tracking', history: 'History', login_phone: 'Log in with your mobile number. We will send you a one-time code.',
    code_sent: 'Code sent to {p}.', test_code: 'Test mode code', code: 'Code', log_in: 'Log in', log_out: 'Log out', points: 'Points', your_ref: 'Your referral code', my_orders: 'My orders', no_orders: 'No orders yet.',
    page_not_found: 'Page not found', page_not_exist: 'The page you are looking for does not exist.', go_home: 'Go to home', help: 'Help', contact: 'Contact', we_accept: 'We accept', rights: 'All rights reserved.',
    powered_by: 'Powered by', order_now: 'Order now', order_now_cod: 'Order now — Cash on delivery', off_limited: '{n}% OFF — limited time', offer_ends: 'Offer ends in', only_left_stock: '🔥 Only {n} left in stock',
    original: '100% original', quality_checked: 'Quality checked before delivery', home_delivery: 'Home delivery', check_then_pay: 'Check, then pay', support: 'Support', call_anytime: 'Call us anytime',
    fill_form: 'Fill in the form. We will call you to confirm.', continue_delivery: 'Continue to delivery details →', coming_soon: 'Coming soon.', video: 'Video', status: 'Status', review_thanks: 'Thank you! Your review will appear after approval.',
    coupon_applied: 'Coupon applied.', language: 'Language', pending: 'Pending', processing: 'Processing', cancelled: 'Cancelled', returned: 'Returned', unpaid: 'unpaid', paid: 'paid', partial: 'partial'
  },
  bn: {
    search: 'পণ্য খুঁজুন…', all_products: 'সব পণ্য', track_order: 'অর্ডার ট্র্যাক', account: 'অ্যাকাউন্ট', my_account: 'আমার অ্যাকাউন্ট', cart: 'কার্ট', home: 'হোম', shop: 'শপ',
    shop_now: 'এখনই কিনুন', order_whatsapp: 'হোয়াটসঅ্যাপে অর্ডার', shop_by_category: 'ক্যাটাগরি অনুযায়ী কিনুন', view_all: 'সব দেখুন →', see_more: 'আরও দেখুন →',
    flash_sale: '⚡ ফ্ল্যাশ সেল', best_picks: 'আপনার জন্য সেরা বাছাই', new_arrivals: 'নতুন এসেছে', customers_say: 'ক্রেতারা যা বলছেন',
    fast_delivery: 'দ্রুত ডেলিভারি', all_bd: 'সারা বাংলাদেশে', cod: 'ক্যাশ অন ডেলিভারি', pay_on_receive: 'পণ্য হাতে পেয়ে টাকা দিন', easy_return: 'সহজ রিটার্ন', if_damaged: 'ভুল বা ক্ষতিগ্রস্ত হলে',
    secure: 'নিরাপদ কেনাকাটা', data_safe: 'আপনার তথ্য সুরক্ষিত', add_to_cart: 'কার্টে যোগ করুন', added: '✓ যোগ হয়েছে', sold_out: 'স্টক শেষ', out_of_stock: 'স্টক নেই', preorder: 'প্রি-অর্ডার',
    only_left: 'মাত্র {n}টি বাকি!', categories: 'ক্যাটাগরি', price: 'দাম', min: 'সর্বনিম্ন', max: 'সর্বোচ্চ', in_stock_only: 'শুধু স্টকে আছে', apply: 'প্রয়োগ করুন',
    newest: 'নতুন', best_selling: 'বেশি বিক্রিত', price_low: 'দাম: কম থেকে বেশি', price_high: 'দাম: বেশি থেকে কম', name: 'নাম', no_products: 'কোনো পণ্য পাওয়া যায়নি', try_another: 'অন্য কিছু খুঁজুন বা অন্য ক্যাটাগরি দেখুন।',
    reviews: 'রিভিউ', save: 'সাশ্রয়', flash_ends: '⚡ ফ্ল্যাশ সেল শেষ হবে', in_stock: '✓ স্টকে আছে', hurry_left: '🔥 তাড়াতাড়ি করুন, স্টকে মাত্র {n}টি!', available_preorder: 'প্রি-অর্ডার করা যাবে',
    choose_option: 'অপশন বাছাই করুন', quantity: 'পরিমাণ', buy_now: 'এখনই কিনুন', chat_messenger: 'মেসেঞ্জারে কথা বলুন', delivery: 'ডেলিভারি', inside: 'ভেতরে', outside: 'বাইরে', free_above: 'ফ্রি',
    cod_available: '💵 ক্যাশ অন ডেলিভারি সুবিধা আছে', share: 'শেয়ার', copy_link: 'লিংক কপি', copied: 'কপি হয়েছে!', product_details: 'পণ্যের বিস্তারিত', no_description: 'এখনো বিবরণ দেওয়া হয়নি।',
    customer_reviews: 'ক্রেতাদের রিভিউ', write_review: 'রিভিউ লিখুন', your_name: 'আপনার নাম', how_product: 'পণ্যটি কেমন লাগলো?', submit_review: 'রিভিউ দিন',
    you_may_like: 'আপনার পছন্দ হতে পারে', recently_viewed: 'সম্প্রতি দেখেছেন', your_cart: 'আপনার কার্ট', cart_empty: 'আপনার কার্ট খালি', start_shopping: 'কেনাকাটা শুরু করুন', remove: 'বাদ দিন',
    order_summary: 'অর্ডারের সারসংক্ষেপ', subtotal: 'সাবটোটাল', calc_at_checkout: 'চেকআউটে হিসাব হবে', coupon_code: 'কুপন কোড', checkout: 'চেকআউট', checkout_btn: 'চেকআউট →', continue_shopping: 'আরও কিনুন',
    delivery_info: 'ডেলিভারির তথ্য', full_name: 'পুরো নাম', mobile: 'মোবাইল নম্বর', send_code: 'কোড পাঠান', verify: 'যাচাই', code_placeholder: '৪ সংখ্যার কোড', otp_hint: 'আপনার নম্বর যাচাইয়ের জন্য একটি কোড পাঠানো হবে।',
    full_address: 'পুরো ঠিকানা', address_ph: 'বাসা, রোড, এলাকা, থানা, জেলা', delivery_area: 'ডেলিভারি এলাকা', inside_city: '{c} এর ভেতরে', outside_city: '{c} এর বাইরে', email_opt: 'ইমেইল (ঐচ্ছিক)',
    note_opt: 'অর্ডার নোট (ঐচ্ছিক)', note_ph: 'সাইজ, রং, ডেলিভারির সময়…', ref_opt: 'রেফারেল কোড (ঐচ্ছিক)', payment_method: 'পেমেন্ট পদ্ধতি', send_to: 'পাঠান',
    advance_note: 'ক্যাশ অন ডেলিভারির জন্য ডেলিভারি চার্জ আগে বিকাশ/নগদে ({n}) পাঠিয়ে নিচে TrxID দিন।', trx: 'ট্রানজেকশন আইডি (TrxID)',
    your_order: 'আপনার অর্ডার', discount: 'ছাড়', total: 'মোট', confirm_order: 'অর্ডার কনফার্ম করুন', safe_note: '🔒 আপনার তথ্য নিরাপদ। প্রতিটি অর্ডার আমরা ফোন করে কনফার্ম করি।', have_coupon: 'কুপন আছে?',
    free: 'ফ্রি', thank_you: 'ধন্যবাদ, {n}!', order_placed: 'আপনার অর্ডার {o} সম্পন্ন হয়েছে। কনফার্ম করতে আমরা {p} নম্বরে কল করবো।', placed: 'অর্ডার হয়েছে', confirmed: 'কনফার্মড', shipped: 'পাঠানো হয়েছে', delivered: 'ডেলিভারি হয়েছে',
    payment: 'পেমেন্ট', address: 'ঠিকানা', track_your_order: 'আপনার অর্ডার ট্র্যাক করুন', order_number: 'অর্ডার নম্বর', track: 'ট্র্যাক করুন', no_order: 'এই নম্বর ও ফোনে কোনো অর্ডার পাওয়া যায়নি।',
    order_was: 'এই অর্ডারটি {s}।', courier: 'কুরিয়ার', tracking: 'ট্র্যাকিং', open_tracking: 'কুরিয়ার ট্র্যাকিং দেখুন', history: 'ইতিহাস', login_phone: 'মোবাইল নম্বর দিয়ে লগইন করুন। আমরা একটি কোড পাঠাবো।',
    code_sent: '{p} নম্বরে কোড পাঠানো হয়েছে।', test_code: 'টেস্ট কোড', code: 'কোড', log_in: 'লগইন', log_out: 'লগআউট', points: 'পয়েন্ট', your_ref: 'আপনার রেফারেল কোড', my_orders: 'আমার অর্ডার', no_orders: 'এখনো কোনো অর্ডার নেই।',
    page_not_found: 'পেজটি পাওয়া যায়নি', page_not_exist: 'আপনি যে পেজটি খুঁজছেন সেটি নেই।', go_home: 'হোমে যান', help: 'সহায়তা', contact: 'যোগাযোগ', we_accept: 'পেমেন্ট', rights: 'সর্বস্বত্ব সংরক্ষিত।',
    powered_by: 'চালিত', order_now: 'এখনই অর্ডার করুন', order_now_cod: 'এখনই অর্ডার করুন — ক্যাশ অন ডেলিভারি', off_limited: '{n}% ছাড় — সীমিত সময়', offer_ends: 'অফার শেষ হবে', only_left_stock: '🔥 স্টকে মাত্র {n}টি',
    original: '১০০% অরিজিনাল', quality_checked: 'ডেলিভারির আগে মান যাচাই', home_delivery: 'হোম ডেলিভারি', check_then_pay: 'দেখে টাকা দিন', support: 'সাপোর্ট', call_anytime: 'যেকোনো সময় কল করুন',
    fill_form: 'ফর্মটি পূরণ করুন। কনফার্ম করতে আমরা কল করবো।', continue_delivery: 'ডেলিভারির তথ্য দিন →', coming_soon: 'শীঘ্রই আসছে।', video: 'ভিডিও', status: 'অবস্থা', review_thanks: 'ধন্যবাদ! অনুমোদনের পর আপনার রিভিউ দেখা যাবে।',
    coupon_applied: 'কুপন যোগ হয়েছে।', language: 'ভাষা', pending: 'অপেক্ষমাণ', processing: 'প্রস্তুত হচ্ছে', cancelled: 'বাতিল', returned: 'ফেরত', unpaid: 'বাকি', paid: 'পরিশোধিত', partial: 'আংশিক'
  }
};
// Checkout / account messages in Bangla (keyed by the English text)
const MSG_BN = {
  'Please enter your name.': 'আপনার নাম লিখুন।',
  'Please enter a valid mobile number (01XXXXXXXXX).': 'সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)।',
  'Please enter your full delivery address.': 'পুরো ডেলিভারি ঠিকানা লিখুন।',
  'Choose a payment method.': 'পেমেন্ট পদ্ধতি বাছাই করুন।',
  'Enter the transaction ID (TrxID) of your payment.': 'আপনার পেমেন্টের ট্রানজেকশন আইডি (TrxID) দিন।',
  'Please pay the delivery charge in advance by bKash/Nagad and enter the TrxID.': 'ডেলিভারি চার্জ আগে বিকাশ/নগদে পাঠিয়ে TrxID দিন।',
  'Please verify your phone number with the code we sent.': 'পাঠানো কোড দিয়ে আপনার ফোন নম্বর যাচাই করুন।',
  'We could not place this order. Please call us to order.': 'অর্ডারটি নেওয়া যায়নি। অর্ডার করতে আমাদের কল করুন।',
  'You have placed several orders today. Please call us to place another order.': 'আজ আপনি কয়েকটি অর্ডার করেছেন। আরেকটি অর্ডারের জন্য আমাদের কল করুন।',
  'We need to confirm this order by phone. Please call us to order.': 'এই অর্ডারটি ফোনে কনফার্ম করতে হবে। অর্ডার করতে আমাদের কল করুন।',
  'This store cannot take more online orders this month. Please call the store.': 'এই মাসে আর অনলাইন অর্ডার নেওয়া সম্ভব নয়। দোকানে কল করুন।',
  'Coupon not found.': 'কুপনটি পাওয়া যায়নি।', 'This coupon is not active yet.': 'এই কুপনটি এখনো চালু হয়নি।', 'This coupon has expired.': 'এই কুপনের মেয়াদ শেষ।',
  'This coupon has reached its limit.': 'এই কুপনের ব্যবহার সীমা শেষ।', 'You have already used this coupon.': 'আপনি এই কুপনটি আগেই ব্যবহার করেছেন।',
  'A product in your cart is no longer available.': 'আপনার কার্টের একটি পণ্য আর পাওয়া যাচ্ছে না।',
  'Enter a valid mobile number.': 'সঠিক মোবাইল নম্বর দিন।', 'Wrong or expired code.': 'ভুল বা মেয়াদোত্তীর্ণ কোড।'
};
const msg = (lang, text) => (lang === 'bn' && MSG_BN[text] ? MSG_BN[text] : text);

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const toBn = (s) => String(s).replace(/\d/g, (d) => BN_DIGITS[d]);

function make(lang) {
  const dict = D[lang] || D.en;
  const t = (k, vars) => {
    let s = dict[k] != null ? dict[k] : (D.en[k] != null ? D.en[k] : k);
    if (vars) for (const [a, b] of Object.entries(vars)) s = s.split('{' + a + '}').join(lang === 'bn' ? toBn(b) : b);
    return s;
  };
  // pick translated field: obj.name / obj.name_bn
  const L = (obj, f) => {
    if (!obj) return '';
    const bn = obj[f + '_bn'], en = obj[f];
    if (lang === 'bn') return bn && String(bn).trim() ? bn : en;
    return en && String(en).trim() ? en : (bn || '');
  };
  const num = (n) => (lang === 'bn' ? toBn(n) : String(n));
  return { t, L, num, lang };
}

module.exports = { make, toBn, D, msg };
