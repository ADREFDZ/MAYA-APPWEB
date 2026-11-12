# 15 — Despliegue y dominios

**Recomendación (3 nov 2026):** Vercel, en un proyecto separado del sitio web, con un subdominio (por ejemplo `sistema.<dominio-de-maya>`). No se recomienda un VPS de Hostinger en esta etapa.

## 1. Por qué Vercel y no un VPS

| Tema | Vercel (Pro) | VPS (Hostinger u otro) |
|---|---|---|
| Next.js | Soporte nativo: server actions, middleware, imágenes | Hay que instalar y mantener Node, el proceso, Nginx y reinicios |
| Seguridad | HTTPS, parches y aislamiento los maneja Vercel | Tú parchas sistema operativo, firewall, SSH y certificados |
| Despliegues | Cada `git push` despliega; URL de vista previa por rama; volver atrás en un clic | Scripts propios |
| Base de datos | Sigue en Supabase | Igual |
| Costo | Pro: US$20/mes por desarrollador, incluye US$20 de uso | Pocos dólares al mes más tu tiempo de administración |
| Límites | Funciones de hasta 800 s en Pro (suficiente para webhooks y el agente) | Sin límite de duración |

El plan **Hobby (gratis) de Vercel es solo para uso personal no comercial**; un sistema de una empresa requiere **Pro**. Un VPS tendría sentido solo si después hiciera falta un proceso que corra todo el tiempo; en ese caso se agrega ese servicio aparte sin mover la app.

## 2. Cómo queda armado

```
<dominio>            → proyecto Vercel "sitio web"     → Supabase maya-db
sistema.<dominio>    → proyecto Vercel "maya-systems"  → Supabase maya-erp
```

- Dos proyectos de Vercel en la misma cuenta, cada uno con su repositorio y sus variables de entorno.
- Dos bases separadas. El sitio nunca lee la base del ERP; si el formulario web debe crear leads, lo hará por una función de API del ERP.

## 3. Pasos (cuando exista el repositorio en GitHub)

1. Subir la carpeta a un repositorio privado de GitHub (sin `node_modules`, `.next` ni `.env.local`; ya están en `.gitignore`).
2. Vercel → **Add New → Project** → importar el repositorio (Next.js se detecta solo).
3. **Settings → Environment Variables:** `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (los valores de `.env.local`). Nunca la llave `service_role` con prefijo `NEXT_PUBLIC_`.
4. Deploy.
5. **Settings → Domains → Add** → `sistema.<dominio>`. Vercel muestra un registro **CNAME** propio del proyecto; se agrega en el DNS donde esté el dominio (si el dominio usa los nameservers de Vercel, se configura solo). No hay que mover el dominio principal.
6. Supabase → Authentication → URL Configuration: `https://sistema.<dominio>` como Site URL y en Redirect URLs.
7. Antes de datos reales: `maya-erp` a Supabase Pro (respaldos) y desactivar el registro público de usuarios.

## 4. Ambientes

- **Producción:** rama `main` → `sistema.<dominio>`.
- **Vista previa:** cada rama genera una URL temporal protegida con inicio de sesión de Vercel.
- **Desarrollo:** `npm run dev` en tu computadora contra `maya-erp` (datos ficticios).
- Más adelante: un proyecto Supabase de staging para no probar contra producción.

## 5. Usuarios

- **Crear acceso:** Supabase → Authentication → Users → Add user (marcar *Auto Confirm User*) o *Invite user*.
- **Asignar roles, sucursal y activar/desactivar:** en la app, Administración → Usuarios y permisos (rol Administrador de sistema).
- La base impide quedarse sin al menos un administrador activo.
