package local.mygent.app;

import java.net.URI;

/** Only host commands emitted by Mygent are local. Never forward a malformed
 * local command to a system handler, which would disclose its fragment. */
record RuneRoute(Target target, String page) {
    enum Target { WORKSPACE, TESTS, PAGE, DROP, EXTERNAL }
    private static final String BASE = "https://mygent.invalid/";

    static RuneRoute parse(String request) {
        if (request == null || !request.startsWith(BASE)) return new RuneRoute(Target.EXTERNAL, null);
        if (request.equals(BASE + "workspace")) return new RuneRoute(Target.WORKSPACE, null);
        if (request.equals(BASE + "tests")) return new RuneRoute(Target.TESTS, null);
        if (request.startsWith(BASE + "tests#")) {
            String ticket = request.substring(BASE.length() + 6);
            if (ticket.matches("[0-9a-f]{16}")) return new RuneRoute(Target.TESTS, ticket);
        }
        if (request.startsWith(BASE + "view#")) {
            String page = request.substring(BASE.length() + 5);
            if (safe(page)) return new RuneRoute(Target.PAGE, page);
        }
        return new RuneRoute(Target.DROP, null);
    }

    static boolean safe(String url) {
        if (url == null || url.length() > 4096) return false;
        try {
            URI uri = URI.create(url);
            return "https".equals(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null;
        } catch (IllegalArgumentException e) { return false; }
    }
}
