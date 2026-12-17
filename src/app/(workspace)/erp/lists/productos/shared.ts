/** Columnas del catálogo que usan la pantalla, las acciones y el tiempo real (una sola lista para no desfasarse). */
export const PRODUCT_COLUMNS =
  "id, sku, name, aliases, product_type, stock_kind, unit_code, category, collection, material, color, finish, origin, thickness_mm, default_length_cm, default_width_cm, weight_kg, sps_supplier_name, reorder_min_qty, source, notes, is_active, updated_at, legacy_sku, sku_material, sku_origin, sku_supplier, sku_finish, sku_format, sku_generated, image_path, tariff_code, sat_product_key";

export const PRICE_COLUMNS = "id, product_id, price_list, currency_code, unit_code, price, is_active";

/** Precio especial con su cliente y producto (lista, detalle y tiempo real usan la misma forma). */
export const CUSTOMER_PRICE_SELECT =
  "id, account_id, product_id, currency_code, unit_code, price, valid_from, valid_to, notes, is_active, accounts(legal_name, trade_name, account_types(name)), products(sku, name, category, material, unit_code, image_path)";
