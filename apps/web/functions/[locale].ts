import { QueryClientProvider } from "@tanstack/react-query";
import { createElement, StrictMode } from "react";
import { renderToReadableStream } from "react-dom/server.edge";
import { StaticRouter } from "react-router-dom";

import { withBrowserSecurityHeaders } from "../security-headers";
import { MotionProvider } from "../src/components/motion-provider";
import { localizedLandingMetadata, localizedSignInUrl } from "../src/lib/landing";
import { createQueryClient } from "../src/lib/query-client";
import { WaitlistPage } from "../src/pages/waitlist-page";
import * as m from "../src/paraglide/messages.js";
import { paraglideMiddleware } from "../src/paraglide/server.js";
import { fetchAccessConfig } from "./access-config";
import { invalidPagesConfigurationResponse, type PagesEnv } from "./env";
import { logPagesFailure, requestIdFor, withRequestId } from "./observability";

interface PagesContext {
  env: PagesEnv;
  params: { locale?: string };
  request: Request;
}

type LocalizedPagesDependencies = { fetchAccessConfig: typeof fetchAccessConfig };

export function createLocalizedPagesHandler(
  dependencies: LocalizedPagesDependencies = { fetchAccessConfig },
) {
  return async function localizedPagesHandler(context: PagesContext) {
    const requestId = requestIdFor(context.request);
    const configurationError = invalidPagesConfigurationResponse(context.env, requestId);
    if (configurationError) return configurationError;

    const locale = context.params.locale;
    if (locale !== "en" && locale !== "fr") {
      return withBrowserSecurityHeaders(
        await context.env.ASSETS.fetch(context.request),
        context.env.API_ORIGIN,
      );
    }

    try {
      const response = await paraglideMiddleware(context.request, async () => {
        const queryClient = createQueryClient();
        const config = await dependencies.fetchAccessConfig(context.env.API, requestId);
        if (!config) {
          return new Response(m.error_request_failed({}, { locale }), { status: 502 });
        }
        if (!config.waitlistEnabled) {
          return Response.redirect(localizedSignInUrl(locale, context.request.url), 302);
        }

        const [template, stream] = await Promise.all([
          context.env.ASSETS.fetch(new Request(new URL("/landing.html", context.request.url))),
          renderToReadableStream(
            createElement(
              StrictMode,
              null,
              createElement(
                QueryClientProvider,
                { client: queryClient },
                createElement(
                  StaticRouter,
                  { basename: `/${locale}`, location: `/${locale}` },
                  createElement(MotionProvider, null, createElement(WaitlistPage)),
                ),
              ),
            ),
          ),
        ]);
        if (!template.ok) return template;

        const html = await new Response(stream).text();
        const origin = new URL(context.request.url).origin;
        const metadata = localizedLandingMetadata(locale, origin);

        return new HTMLRewriter()
          .on("html", {
            element(element) {
              element.setAttribute("lang", locale);
            },
          })
          .on("title", {
            element(element) {
              element.setInnerContent(metadata.title);
            },
          })
          .on('meta[name="description"]', {
            element(element) {
              element.setAttribute("content", metadata.description);
            },
          })
          .on("head", {
            element(element) {
              element.append(metadata.links, { html: true });
            },
          })
          .on("#root", {
            element(element) {
              element.setInnerContent(html, { html: true });
            },
          })
          .transform(template);
      });
      return withBrowserSecurityHeaders(withRequestId(response, requestId), context.env.API_ORIGIN);
    } catch (error) {
      logPagesFailure({
        event: "request.failed",
        requestId,
        method: context.request.method,
        route: "/:locale",
        status: 500,
        error,
      });
      return withBrowserSecurityHeaders(
        withRequestId(
          new Response(m.error_request_failed({}, { locale }), { status: 500 }),
          requestId,
        ),
        context.env.API_ORIGIN,
      );
    }
  };
}

export const onRequest = createLocalizedPagesHandler();
