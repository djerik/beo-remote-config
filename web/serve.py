"""Local web server for the tool.

Usage: python serve.py [port]      (default: 8000; open http://localhost:8000/)

Python's built-in `python -m http.server` has a queue of only 5 pending
connections. The page fetches over 70 small modules at once, and the server
then occasionally refuses some of them, which shows up as a blank page or
"the module could not be loaded". This version has a longer queue and asks
the browser not to cache the files, so changes show up immediately.
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(SimpleHTTPRequestHandler):
    # HTTP/1.1 lets the browser reuse its connections. With HTTP/1.0 a new
    # connection is opened per file, and with over a hundred modules in a row Windows
    # occasionally refuses some of them, even with a long queue.
    protocol_version = "HTTP/1.1"
    timeout = 30  # close an idle connection after half a minute
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):  # only errors are logged
        if args and str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            super().log_message(fmt, *args)


class Server(ThreadingHTTPServer):
    request_queue_size = 1024
    daemon_threads = True
    # On Windows, address reuse means two servers can listen on the same
    # port at once, after which connections end up at random. Turn it off, so
    # an extra server fails clearly instead.
    allow_reuse_address = False


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    root = Path(__file__).resolve().parent
    server = Server(("127.0.0.1", port), partial(Handler, directory=str(root)))
    print(f"Serving {root} at http://localhost:{port}/  (Ctrl+C stops)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
