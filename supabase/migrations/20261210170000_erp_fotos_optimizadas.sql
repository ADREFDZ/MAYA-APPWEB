-- ERP · Fotos de producto optimizadas (ADR-076). 10 dic 2026.
-- Cada foto guarda la original intacta + una copia para ver en grande y una miniatura (WebP, hechas en el navegador).
-- 1) La original puede pesar hasta 15 MB (fotos de celular de alta resolución).
-- 2) Quien administra el catálogo puede borrar archivos del bucket: al cambiar una foto se borra la anterior completa.
--    Borrar exige también poder «ver» el archivo por la API (la lectura pública por URL no cuenta), así que se agrega
--    una política de lectura solo para quien administra el catálogo.
-- Solo cambia el límite del bucket y agrega dos políticas; no borra nada.

update storage.buckets
   set file_size_limit = 15728640
 where id = 'product-images';

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'maya_product_images_delete') then
    create policy maya_product_images_delete on storage.objects for delete to authenticated
      using (bucket_id = 'product-images' and (select private.has_permission('erp.catalog.manage')));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'maya_product_images_select') then
    create policy maya_product_images_select on storage.objects for select to authenticated
      using (bucket_id = 'product-images' and (select private.has_permission('erp.catalog.manage')));
  end if;
end $$;

-- Para deshacer:
-- update storage.buckets set file_size_limit = 5242880 where id = 'product-images';
-- drop policy if exists maya_product_images_delete on storage.objects;
-- drop policy if exists maya_product_images_select on storage.objects;
