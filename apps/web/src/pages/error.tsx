import type { WebLang } from '../lang';
import { strings } from '../lang';
import { Layout } from '../layout';

// The pages for "not there" (404: unknown, withdrawn or invalid) and "the API failed" (502).
// Neither says which; a withdrawn blog looks exactly like one that never existed.

export type ErrorKind = 'notFound' | 'badGateway';

export function ErrorPage(props: {
  lang: WebLang;
  kind: ErrorKind;
  path: string;
  baseUrl?: string;
}) {
  const s = strings(props.lang);
  const title = props.kind === 'notFound' ? s.notFound : s.badGateway;
  const hint = props.kind === 'notFound' ? s.notFoundHint : s.badGatewayHint;
  return (
    <Layout
      lang={props.lang}
      title={title}
      description={hint}
      path={props.path}
      baseUrl={props.baseUrl}
      noindex
    >
      <div class="error-page">
        <h1>{title}</h1>
        <p class="muted">{hint}</p>
      </div>
    </Layout>
  );
}

export function HomePage(props: { lang: WebLang; baseUrl?: string }) {
  const s = strings(props.lang);
  return (
    <Layout
      lang={props.lang}
      title={s.appName}
      description={s.tagline}
      path="/"
      baseUrl={props.baseUrl}
    >
      <div class="error-page">
        <h1>{s.appName}</h1>
        <p class="muted">{s.tagline}</p>
      </div>
    </Layout>
  );
}
