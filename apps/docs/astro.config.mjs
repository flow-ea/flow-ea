// The documentation site (16.6), served by the web container under /docs and built into its image.
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';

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
        { label: 'Reference', translations: { fr: 'Référence', pl: 'Dokumentacja techniczna' }, items: [{ autogenerate: { directory: 'reference' } }] },
      ],
      customCss: ['./src/styles/flow.css'],
      components: { Head: './src/components/Head.astro', SiteTitle: './src/components/SiteTitle.astro' },
      plugins: [starlightLinksValidator({ errorOnLocalLinks: false, exclude: ['/', '/docs/metamodel.schema.json'] })],
    }),
  ],
});
