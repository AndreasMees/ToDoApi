const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { TextDecoder } = require("node:util");

const PAGE_SIZE = 30;
const EXPECTED_COLUMNS = 11;
const CODE_COLUMN = 0;
const NAME_COLUMN = 1;
const PRICE_COLUMN = 10;
const ALLOWED_PARAMS = new Set(["name", "sn", "code", "page", "sort"]);

function parseTsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === "\t") {
      row.push(field);
      field = "";
    } else if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  if (quoted) {
    throw new Error("The TSV file ends inside a quoted field");
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function parsePrice(value, rowNumber) {
  const text = value.trim().replace(",", ".");
  if (text === "") {
    return null;
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) {
    throw new Error(`Invalid price in TSV row ${rowNumber}: ${value}`);
  }

  const price = Number(text);
  if (!Number.isFinite(price)) {
    throw new Error(`Invalid price in TSV row ${rowNumber}: ${value}`);
  }
  return price;
}

function loadParts(filePath) {
  const bytes = fs.readFileSync(filePath);
  const text = new TextDecoder("windows-1257").decode(bytes);
  const replacementCount = text.split("\uFFFD").length - 1;
  if (replacementCount > 0) {
    console.warn(
      `Warning: ${replacementCount} character(s) could not be decoded as Windows-1257.`
    );
  }

  const rows = parseTsv(text);
  return rows.map((row, index) => {
    const rowNumber = index + 1;
    if (row.length !== EXPECTED_COLUMNS) {
      throw new Error(
        `TSV row ${rowNumber} has ${row.length} columns; expected ${EXPECTED_COLUMNS}.`
      );
    }

    const sourceColumns = {};
    for (let column = 3; column <= 10; column += 1) {
      sourceColumns[column] = row[column - 1];
    }

    return {
      code: row[CODE_COLUMN].trim(),
      name: row[NAME_COLUMN].trim(),
      price: parsePrice(row[PRICE_COLUMN], rowNumber),
      sourceColumns,
      sourceIndex: index,
    };
  });
}

function getSingleParams(url) {
  const params = {};
  for (const [key, value] of url.searchParams) {
    if (!ALLOWED_PARAMS.has(key)) {
      throw new Error(`Unsupported query parameter: ${key}`);
    }
    if (Object.hasOwn(params, key)) {
      throw new Error(`Query parameter '${key}' must be supplied once`);
    }
    params[key] = value;
  }
  return params;
}

function searchParts(parts, params) {
  if (params.sn !== undefined && params.code !== undefined) {
    throw new Error("Use either 'sn' or 'code', not both");
  }
  if (params.sort !== undefined && !["price", "-price"].includes(params.sort)) {
    throw new Error("Supported sort values are 'price' and '-price'");
  }

  const codeQuery = params.sn ?? params.code;
  const nameQuery = params.name?.toLocaleLowerCase();
  const matches = parts.filter((part) => {
    const nameMatches =
      !nameQuery || part.name.toLocaleLowerCase().includes(nameQuery);
    const codeMatches =
      codeQuery === undefined ||
      part.code.toLocaleLowerCase() === codeQuery.toLocaleLowerCase();
    return nameMatches && codeMatches;
  });

  if (params.sort !== undefined) {
    const descending = params.sort === "-price";
    matches.sort((left, right) => {
      if (left.price === null) return right.price === null ? 0 : 1;
      if (right.price === null) return -1;
      if (left.price === right.price) {
        return left.sourceIndex - right.sourceIndex;
      }
      return (left.price - right.price) * (descending ? -1 : 1);
    });
  }

  return matches;
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

function createServer(parts) {
  return http.createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Method not allowed" });
      return;
    }
    if (url.pathname !== "/spare-parts") {
      sendJson(response, 404, { error: "Not found" });
      return;
    }

    try {
      const params = getSingleParams(url);
      const pageText = params.page ?? "1";
      if (!/^\d+$/.test(pageText)) {
        throw new Error("'page' must be a positive integer");
      }
      const page = Number(pageText);
      if (!Number.isSafeInteger(page) || page < 1) {
        throw new Error("'page' must be a positive integer");
      }

      const matches = searchParts(parts, params);
      const start = (page - 1) * PAGE_SIZE;
      const items = matches.slice(start, start + PAGE_SIZE).map((part) => ({
        code: part.code,
        name: part.name,
        price: part.price,
        sourceColumns: part.sourceColumns,
      }));

      sendJson(response, 200, {
        page,
        pageSize: PAGE_SIZE,
        total: matches.length,
        totalPages: Math.ceil(matches.length / PAGE_SIZE),
        items,
      });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
    }
  });
}

const filePath =
  process.argv[2] || process.env.LE_FILE || path.join(__dirname, "LE.csv");
const port = Number(process.env.PORT || 3300);
const host = process.env.HOST || "127.0.0.1";

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("PORT must be an integer between 1 and 65535.");
  process.exit(1);
}

let parts;
try {
  parts = loadParts(filePath);
} catch (error) {
  console.error(`Could not load ${filePath}: ${error.message}`);
  process.exit(1);
}

const server = createServer(parts);
server.on("error", (error) => {
  console.error(`Could not start HTTP server: ${error.message}`);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(
    `Loaded ${parts.length} parts. API listening at http://${host}:${port}/spare-parts`
  );
});
