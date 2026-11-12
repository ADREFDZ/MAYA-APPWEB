-- Corrección: León es el showroom (con su inventario) y por ahora es la única ubicación.
-- Cancún queda inactivo hasta confirmar si existe y cómo opera.
update public.warehouses
   set kind = 'showroom', holds_stock = true, name = 'Showroom León', is_active = true,
       notes = 'Showroom y bodega de MAYA. Única ubicación activa por ahora.', updated_at = now()
 where code = 'LEON';
update public.warehouses
   set is_active = false, holds_stock = false,
       notes = 'Inactivo: pendiente de confirmar si existe y cómo opera.', updated_at = now()
 where code = 'CANCUN';
update public.branches set name = 'León', updated_at = now() where code = 'MSI';
update public.branches set is_active = false, updated_at = now() where code = 'MSI-SURESTE';
update public.erp_module_items set label = 'Almacenes (León activo; demás ubicaciones por confirmar)', updated_at = now()
 where module_code = 'catalogos' and label like 'Almacenes (León CEDIS%';
