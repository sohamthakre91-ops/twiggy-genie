CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
  description text NOT NULL, lat double precision NOT NULL, lng double precision NOT NULL,
  rating numeric NOT NULL, open_hours text NOT NULL, is_open boolean NOT NULL,
  price_band int NOT NULL CHECK (price_band BETWEEN 1 AND 4)
);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants,
  name text NOT NULL, veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL, spice_level int NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens text[] NOT NULL, price int NOT NULL CHECK (price > 0),
  prep_minutes int NOT NULL CHECK (prep_minutes > 0), rating numeric NOT NULL
);
CREATE INDEX IF NOT EXISTS menu ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS location_cuisine ON restaurants(city,cuisine);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE, password_hash text,
  is_eval boolean NOT NULL DEFAULT false,
  CHECK ((is_eval AND email IS NULL AND password_hash IS NULL)
      OR (NOT is_eval AND email IS NOT NULL AND password_hash IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users,
  expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS profiles (
  user_id uuid PRIMARY KEY REFERENCES users, address text, city text NOT NULL,
  lat double precision, lng double precision,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens text[] NOT NULL, budget int CHECK (budget >= 0),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
  restaurant_id text REFERENCES restaurants, revision bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','closed')),
  request_budget int, request_allergens text[], request_diet text,
  UNIQUE(id,user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS active_cart ON carts(user_id) WHERE status='active';
CREATE TABLE IF NOT EXISTS cart_items (
  cart_id uuid REFERENCES carts, dish_id text REFERENCES dishes,
  quantity int NOT NULL CHECK(quantity>0), PRIMARY KEY(cart_id,dish_id)
);
CREATE TABLE IF NOT EXISTS confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cart_id uuid NOT NULL, user_id uuid NOT NULL,
  revision bigint NOT NULL, snapshot jsonb NOT NULL, total int NOT NULL CHECK(total>0),
  warned_at timestamptz, acknowledged_at timestamptz, token_hash text UNIQUE,
  issued_at timestamptz, expires_at timestamptz, used_at timestamptz,
  FOREIGN KEY(cart_id,user_id) REFERENCES carts(id,user_id), UNIQUE(id,user_id),
  CHECK ((token_hash IS NULL AND issued_at IS NULL AND expires_at IS NULL AND used_at IS NULL)
    OR (token_hash IS NOT NULL AND issued_at IS NOT NULL AND expires_at IS NOT NULL
      AND expires_at=issued_at + interval '5 minutes'
      AND (total<=2000 OR (warned_at IS NOT NULL AND acknowledged_at IS NOT NULL
        AND warned_at<acknowledged_at AND acknowledged_at<=issued_at))))
);
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
  confirmation_id uuid UNIQUE NOT NULL, restaurant_id text NOT NULL REFERENCES restaurants,
  delivery_address text NOT NULL, total int NOT NULL CHECK(total>0),
  status text NOT NULL CHECK(status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  next_transition_at timestamptz,
  FOREIGN KEY(confirmation_id,user_id) REFERENCES confirmations(id,user_id)
);
CREATE TABLE IF NOT EXISTS order_items (
  order_id uuid REFERENCES orders, dish_id text REFERENCES dishes,
  quantity int NOT NULL CHECK(quantity>0), unit_price int NOT NULL CHECK(unit_price>0),
  PRIMARY KEY(order_id,dish_id)
);

CREATE TABLE IF NOT EXISTS group_baskets (
  invite_hash text PRIMARY KEY,
  host uuid NOT NULL UNIQUE REFERENCES users,
  cart_id uuid NOT NULL,
  restaurant_id text NOT NULL REFERENCES restaurants,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
  revision int NOT NULL DEFAULT 0,
  FOREIGN KEY(cart_id,host) REFERENCES carts(id,user_id)
);
CREATE TABLE IF NOT EXISTS group_choices (
  invite_hash text REFERENCES group_baskets ON DELETE CASCADE,
  member uuid REFERENCES users,
  dish_id text REFERENCES dishes,
  quantity int NOT NULL CHECK(quantity BETWEEN 1 AND 10),
  PRIMARY KEY(invite_hash,member,dish_id)
);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS chat_allergens text[] NOT NULL DEFAULT '{}';
