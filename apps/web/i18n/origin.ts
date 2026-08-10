function validatePublicOrigin(value: string | undefined): URL {
  if (!value) {
    throw new Error("DEXERA_PUBLIC_ORIGIN is required for a production build.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("DEXERA_PUBLIC_ORIGIN must be a valid absolute URL.");
  }

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error(
      "DEXERA_PUBLIC_ORIGIN must be a credential-free HTTP(S) origin without a path, query, or fragment.",
    );
  }

  return url;
}

function getPublicOrigin(): URL {
  const configuredOrigin = process.env.DEXERA_PUBLIC_ORIGIN;
  if (!configuredOrigin && process.env.NODE_ENV === "development") {
    const port = process.env.PORT ?? "3000";
    return validatePublicOrigin(`http://localhost:${port}`);
  }
  return validatePublicOrigin(configuredOrigin);
}

export { getPublicOrigin, validatePublicOrigin };
