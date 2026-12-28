-- =====================================================================
-- Savvy Salli — add the Feb 6 "Men's closet clean-out" sale and its 11 items
-- Run AFTER you have logged in to savvysalli.com/seller once with the
-- email below (that creates your seller account).
-- If you logged in with a different email, change it on the next line.
-- =====================================================================
with me as (
  select id from auth.users where lower(email) = lower('askSavvysalli@gmail.com')
), s as (
  insert into public.sales (slug, seller_id, title, description, town, zip, kind,
                            shop_closes, pickup_date, pickup_window, cause_id, give_pct, status)
  select 'myh-feb6', me.id, 'Men’s closet clean-out',
         'Eleven like-new pieces from Nike, Under Armour, Lucky Brand and more, mostly men’s small and medium. Every dollar goes to Melrose Youth Hockey.',
         'Melrose', '02176', 'virtual', date '2027-02-05', date '2027-02-06', '10am–1pm',
         (select id from public.causes where name = 'Melrose Youth Hockey' limit 1), 100, 'live'
  from me
  returning id
)
insert into public.items (sale_id, sort, title, brand, size, category, condition, description, price, photo_path)
select s.id, v.* from s, (values
  (1,  'Black athletic shorts',          'All in Motion',   'Men’s M', 'Shorts',   'Like new',  'Built-in liner, zip pocket, recycled fabric.', 5,  '/img/items/black-shorts.jpg'),
  (2,  'Black athletic shorts, pair #2', 'All in Motion',   'Men’s M', 'Shorts',   'Like new',  'The twin pair. Grab both for laundry day.',    5,  '/img/items/black-shorts.jpg'),
  (3,  'Gray Dri-FIT training shorts',   'Nike',            'Men’s M', 'Shorts',   'Like new',  'Drawstring waist, pockets, sweat-wicking.',    8,  '/img/items/nike-shorts.jpg'),
  (4,  'Flamingo print swim trunks',     'Old Navy',        'Men’s S', 'Shorts',   'Excellent', 'Flamingos, palms and a mesh liner.',           5,  '/img/items/swim-trunks.jpg'),
  (5,  'Gray golf pants',                'Under Armour',    '30 / 30', 'Pants',    'Like new',  'Stretchy, with a grip-strip waistband.',       8,  '/img/items/golf-pants.jpg'),
  (6,  '361 Vintage Straight jeans',     'Lucky Brand',     '32 / 30', 'Pants',    'Excellent', 'Classic dark wash, clover pocket lining.',     10, '/img/items/lucky-jeans.jpg'),
  (7,  'Olive fleece joggers',           'Nike',            'Men’s M', 'Pants',    'Excellent', 'Soft fleece, cuffed ankles, cozy.',            10, '/img/items/nike-joggers.jpg'),
  (8,  'Charcoal golf polo',             'FLX',             'Men’s S', 'Shirts',   'Like new',  'Textured knit, white-tipped collar.',          8,  '/img/items/polo-dark.jpg'),
  (9,  'Light gray golf polo',           'FLX',             'Men’s S', 'Shirts',   'Like new',  'Honeycomb texture, quick-drying.',             8,  '/img/items/polo-light.jpg'),
  (10, 'Olive knit camp shirt',          'Goodfellow & Co', 'Men’s S', 'Shirts',   'Excellent', 'Relaxed camp collar, chest pocket.',           6,  '/img/items/camp-shirt.jpg'),
  (11, 'Brown roll-neck sweater',        'Hedge',           'Men’s S', 'Sweaters', 'Excellent', '100% cotton chunky knit.',                     8,  '/img/items/hedge-sweater.jpg')
) as v(sort, title, brand, size, category, condition, description, price, photo_path);

-- Check: this should show 11
select count(*) as items_added from public.items i join public.sales s on s.id = i.sale_id where s.slug = 'myh-feb6';
