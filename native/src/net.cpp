// Plain web requests for the streaming sign-in page; see src/streaming.ts.
#include "engine.h"

json net(const json &args) {
    Request request;
    request.url = text(args, "url");
    request.method = text(args, "method");
    if (request.method.empty()) request.method = "GET";
    request.body = text(args, "body");
    request.seconds = 30;
    if (auto &headers = at(args, "headers"); headers.is_object())
        for (auto &[name, value] : headers.items())
            if (value.is_string()) request.headers[name] = value.get<std::string>();
    Response got = fetch(request);
    return {{"status", got.status}, {"body", got.body}};
}
