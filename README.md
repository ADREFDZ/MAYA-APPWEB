# MAYA STONE IMPORTS — Plan maestro CRM + ERP

**Estado:** documento de descubrimiento y arquitectura preliminar  
**Versión:** 0.1 — 3 de noviembre de 2026  
**Idioma:** español  
**Uso:** entregar este paquete a Claude Desktop / Claude Code como contexto del proyecto.

## Propósito

Diseñar y desarrollar progresivamente una plataforma empresarial para MAYA STONE IMPORTS que integre CRM, ventas, inventario, compras, finanzas, marketing, dirección y, mediante integración especializada, contabilidad/facturación fiscal mexicana.

Este paquete define objetivos, alcance, procesos, arquitectura propuesta, modelo conceptual de datos, permisos, integraciones, controles, roadmap y reglas para el trabajo asistido por IA.

## Cómo utilizarlo con Claude

1. Copia esta carpeta completa al directorio raíz de un repositorio nuevo.
2. Abre ese directorio desde Claude Desktop con las capacidades de trabajo con archivos/código que tengas habilitadas.
3. Lee primero `CLAUDE.md`.
4. Pide a Claude que lea todos los archivos de `docs/` y que haga una revisión de consistencia, sin generar código todavía.
5. Completa las decisiones pendientes de `docs/10-preguntas-y-decisiones-pendientes.md`.
6. Aprueba el alcance del MVP y la arquitectura antes de iniciar la implementación.

## Índice

- `CLAUDE.md`: instrucciones permanentes para el agente.
- `docs/00-vision-y-principios.md`: visión, objetivos y principios.
- `docs/01-alcance-y-requisitos.md`: módulos y requisitos funcionales.
- `docs/02-procesos-de-negocio.md`: flujos operativos de extremo a extremo.
- `docs/03-arquitectura-tecnica.md`: arquitectura y stack propuestos.
- `docs/04-modelo-de-datos.md`: entidades y relaciones conceptuales.
- `docs/05-roles-y-permisos.md`: control de acceso.
- `docs/06-integraciones-y-migracion.md`: Monday, STONE PROFIT, CFDI y estrategia de transición.
- `docs/07-roadmap-y-entregables.md`: fases y criterios de salida.
- `docs/08-seguridad-pruebas-y-operacion.md`: seguridad, calidad, respaldos y despliegue.
- `docs/09-experiencia-de-usuario.md`: navegación, vistas y principios UX.
- `docs/10-preguntas-y-decisiones-pendientes.md`: información que debe validarse con MAYA.
- `docs/11-glosario-y-reglas-de-datos.md`: términos y convenciones.
- `docs/12-crm-omnicanal-y-agente.md`: CRM, bandeja WhatsApp/Instagram y agente de leads.
- `docs/13-plan-de-construccion-y-modelo-v1.md`: paso a paso y modelo de datos.
- `docs/14-sistema-de-diseno.md`: tokens, componentes y reglas visuales.
- `docs/15-despliegue.md`: Vercel, subdominio y usuarios.

## Advertencia importante

Este documento no sustituye el levantamiento de procesos, la revisión técnica de Monday y STONE PROFIT SISTEM, la validación contable/fiscal ni la aprobación de dirección. Las tecnologías y reglas marcadas como **propuestas** deben confirmarse antes de comprometerse con ellas.

No migrar datos reales ni reemplazar sistemas actuales hasta completar pruebas de conciliación y aceptación por los responsables de cada área.
