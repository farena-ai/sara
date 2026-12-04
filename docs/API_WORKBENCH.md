# API workbench

Open a project's page, tab **Build**, card **API workbench** (owner only; hidden in the Simple view).

## Requests

- Pick the method, type the address, add headers and a body, press **Send**. The answer shows the
  status, the time, the size, the headers and the body (JSON is pretty-printed). Requests stop after
  20 seconds.
- **Variables**: one per line, `name=value`, like `baseUrl=http://127.0.0.1:4010`. Write
  `{{baseUrl}}/items` to use one.
- Keys and tokens belong in the project's **Secrets**, never in a variable: write `{{API_KEY}}` and
  the secret's value is filled in when the request is sent. That value is masked as `***` in every
  answer and in the history.
- **Save to the collection** keeps a request in a named collection; **Run all** sends them in order
  and marks each one that didn't answer as expected.

## Contract tests from OpenAPI

- Pick the project's `openapi.json` or `openapi.yaml` (the usual places are found), or its API
  design from Data and API, and the address of the running API.
- **Run the contract tests** calls every GET and checks the status and the JSON against the schemas
  (missing required fields, wrong types).
- **Also calls that change things** adds POST, PUT, PATCH and DELETE, but only against this computer
  (a mock or a dev server), never another one.
- **Write the test file** writes `tests/contract.test.mjs`, which the project runs itself with
  `node --test tests/contract.test.mjs`.

## Mock for front-end work

**Make the mock from this file** turns the OpenAPI file into the project's mock API (its examples, or
samples made from the schemas). Start it from **Data and API**; the front end can then work before
the real server exists.

## In chat

- *"Send a GET to {{baseUrl}}/health."* (`api_request`; a GET runs on its own)
- *"POST a new item to the staging API."* (a change sent to another computer asks you first)
- *"Run the contract tests against the dev server."* (`api_contract`)
