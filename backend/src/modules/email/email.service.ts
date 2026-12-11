import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { Transporter } from 'nodemailer';
import { AppConfiguration } from '../../config/configuration';

export interface SendMailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter: Transporter | null;
  private readonly fromAddress: string;

  constructor(private readonly configService: ConfigService<AppConfiguration, true>) {
    const smtp = this.configService.get('smtp', { infer: true });
    this.fromAddress = smtp.from;

    if (smtp.host && smtp.user && smtp.pass) {
      this.transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.port === 465,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
      });
    } else {
      this.transporter = null;
    }
  }

  async sendMail(input: SendMailInput): Promise<void> {
    if (!this.transporter) {
      this.logger.warn(
        `SMTP not configured; skipping email to ${input.to} (${input.subject})`,
      );
      return;
    }

    await this.transporter.sendMail({
      from: this.fromAddress,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
  }

  async sendPasswordResetEmail(
    to: string,
    fullName: string,
    resetLink: string,
  ): Promise<void> {
    await this.sendMail({
      to,
      subject: 'Gagana Tharu BMS — Password Reset',
      text: `Hello ${fullName},\n\nUse the link below to reset your password (valid for 60 minutes):\n${resetLink}\n\nIf you did not request this, you can safely ignore this email.`,
      html: `<p>Hello ${fullName},</p><p>Use the link below to reset your password (valid for 60 minutes):</p><p><a href="${resetLink}">${resetLink}</a></p><p>If you did not request this, you can safely ignore this email.</p>`,
    });
  }
}
