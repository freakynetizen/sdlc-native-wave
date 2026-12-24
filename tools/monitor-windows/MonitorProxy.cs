// The link between IIS and the session monitor. IIS has signed the person in with their Windows account before this runs.
// It sends the request on to the monitor on this machine with the name IIS found and the secret both share. Of the
// headers of the browser only the few in Copied go along, so nobody can put a name there themselves.
// IIS compiles this file (App_Code): .NET Framework 4.x of Windows, nothing to install.
using System;
using System.Configuration;
using System.IO;
using System.Net;
using System.Security.Principal;
using System.Text;
using System.Threading.Tasks;
using System.Web;

public class MonitorProxy : HttpTaskAsyncHandler
{
    static readonly string Target = "http://127.0.0.1:" + ConfigurationManager.AppSettings["MonitorPort"];
    static readonly string Secret = ConfigurationManager.AppSettings["MonitorSecret"];
    static readonly string[] Copied = { "X-Monitor", "Sec-Fetch-Site" };

    static MonitorProxy() { ServicePointManager.DefaultConnectionLimit = 200; }

    public override bool IsReusable { get { return true; } }

    public override async Task ProcessRequestAsync(HttpContext context)
    {
        HttpRequest from = context.Request;
        context.Response.TrySkipIisCustomErrors = true;
        WindowsIdentity who = context.User == null ? null : context.User.Identity as WindowsIdentity;
        if (who == null || !who.IsAuthenticated || who.IsAnonymous || who.IsGuest || who.IsSystem) { Fail(context, 401, "Windows chưa xác thực được tài khoản của bạn"); return; }

        HttpWebRequest to = (HttpWebRequest)WebRequest.Create(Target + from.RawUrl);
        to.Method = from.HttpMethod;
        to.Proxy = null;
        to.AllowAutoRedirect = false;
        to.UseDefaultCredentials = false;
        to.ServicePoint.Expect100Continue = false;
        foreach (string name in Copied) if (from.Headers[name] != null) to.Headers[name] = from.Headers[name];
        to.Headers["X-Monitor-Login"] = Uri.EscapeDataString(who.Name);
        to.Headers["X-Monitor-Host"] = from.Headers["Host"] ?? "";
        to.Headers["X-Monitor-Secret"] = Secret;

        try
        {
            if (from.ContentLength > 0)
            {
                to.ContentLength = from.ContentLength;
                using (Stream body = await to.GetRequestStreamAsync()) await from.GetBufferlessInputStream().CopyToAsync(body);
            }
            else if (from.HttpMethod != "GET" && from.HttpMethod != "HEAD") to.ContentLength = 0;

            HttpWebResponse got;
            try { got = (HttpWebResponse)await to.GetResponseAsync(); }
            catch (WebException e) { got = e.Response as HttpWebResponse; if (got == null) throw; } // 4xx and 5xx of the monitor are answers too
            using (got)
            {
                context.Response.StatusCode = (int)got.StatusCode;
                context.Response.ContentType = got.ContentType;
                foreach (string name in new[] { "Cache-Control", "Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy" })
                    if (got.Headers[name] != null) context.Response.AppendHeader(name, got.Headers[name]);
                using (Stream body = got.GetResponseStream()) await body.CopyToAsync(context.Response.OutputStream);
            }
        }
        catch (WebException) { Fail(context, 502, "Monitor chưa chạy trên máy chủ. Hãy báo người quản trị."); }
    }

    static void Fail(HttpContext context, int status, string text)
    {
        context.Response.StatusCode = status;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.ContentEncoding = Encoding.UTF8;
        context.Response.Write("{\"error\":\"" + text + "\"}");
    }
}
