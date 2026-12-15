using System.Net;
using System.Net.Mail;

namespace NetHack.Services;

public interface IEmailService
{
    bool IsConfigured { get; }
    Task<bool> SendEmailAsync(string toEmail, string subject, string htmlBody, CancellationToken ct = default);
}

public class GmailSmtpEmailService : IEmailService
{
    private readonly IConfiguration _config;
    private readonly ILogger<GmailSmtpEmailService> _logger;

    public GmailSmtpEmailService(IConfiguration config, ILogger<GmailSmtpEmailService> logger)
    {
        _config = config;
        _logger = logger;
    }

    private string SenderEmail => _config["Email:SenderEmail"]?.Trim() ?? "";
    private string AppPassword => _config["Email:AppPassword"]?.Trim() ?? "";

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(SenderEmail) &&
        !string.IsNullOrWhiteSpace(AppPassword);

    public async Task<bool> SendEmailAsync(string toEmail, string subject, string htmlBody, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(toEmail))
        {
            return false;
        }

        if (!IsConfigured)
        {
            _logger.LogInformation("Gmail SMTP not configured. Skipped email to {Recipient} ({Subject}).", toEmail, subject);
            return false;
        }

        var host = _config["Email:SmtpHost"] ?? "smtp.gmail.com";
        var port = int.TryParse(_config["Email:SmtpPort"], out var p) ? p : 587;
        var senderName = _config["Email:SenderName"] ?? "ExamSphere";

        try
        {
            using var message = new MailMessage
            {
                From = new MailAddress(SenderEmail, senderName),
                Subject = subject,
                Body = htmlBody,
                IsBodyHtml = true
            };
            message.To.Add(toEmail.Trim());

            using var client = new SmtpClient(host, port)
            {
                EnableSsl = true,
                UseDefaultCredentials = false,
                Credentials = new NetworkCredential(SenderEmail, AppPassword),
                Timeout = 15000
            };

            await client.SendMailAsync(message, ct);
            _logger.LogInformation("Sent email to {Recipient}: {Subject}", toEmail, subject);
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to send email via Gmail SMTP to {Recipient}.", toEmail);
            return false;
        }
    }
}
