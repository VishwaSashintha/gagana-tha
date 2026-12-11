import { DocumentBuilder } from '@nestjs/swagger';

export function buildSwaggerConfig() {
  return new DocumentBuilder()
    .setTitle('Gagana Tharu BMS API')
    .setDescription('Business Management System REST API')
    .setVersion('1.1.0')
    .addCookieAuth('gt_at')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-CSRF-Token' }, 'csrf-token')
    .build();
}
