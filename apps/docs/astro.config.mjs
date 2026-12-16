// The documentation site (16.6), served by the web container under /docs and built into its image.
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import starlightOpenAPI, { openAPISidebarGroups } from 'starlight-openapi';

export default defineConfig({
  base: '/docs',
  trailingSlash: 'always',
  integrations: [
    starlight({
      title: 'Flow',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/flow-ea/flow-ea' }],
      // English pages are the source. A page not yet translated is shown in English, with a notice.
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        fr: { label: 'Français', lang: 'fr' },
        pl: { label: 'Polski', lang: 'pl' },
      },
      sidebar: [
        { label: 'User guide', translations: { fr: 'Guide de l’utilisateur', pl: 'Podręcznik użytkownika' }, items: [{ autogenerate: { directory: 'user-guide' } }] },
        { label: 'Running Flow', translations: { fr: 'Exploiter Flow', pl: 'Uruchamianie Flow' }, items: [{ autogenerate: { directory: 'operations' } }] },
        { label: 'Integrations', translations: { fr: 'Intégrations', pl: 'Integracje' }, items: [{ autogenerate: { directory: 'integrations' } }] },
        { label: 'Reference', translations: { fr: 'Référence', pl: 'Dokumentacja techniczna' }, items: [{ autogenerate: { directory: 'reference' } }, ...openAPISidebarGroups] },
      ],
      customCss: ['./src/styles/flow.css'],
      components: { Head: './src/components/Head.astro', SiteTitle: './src/components/SiteTitle.astro' },
      plugins: [
        // The API reference (13.9), a page per operation, from the file that npm run spec -w @flow-ea/api writes.
        starlightOpenAPI([{ base: 'reference/api', schema: './public/openapi.json', sidebar: { label: 'API', collapsed: true, operations: { badges: true } } }]),
        // It writes its pages itself, so the validator cannot see them.
        starlightLinksValidator({ errorOnLocalLinks: false, exclude: ['/', '/docs/*.json', '/docs/reference/api/', '/docs/reference/api/**'] }),
      ],
    }),
  ],
});
