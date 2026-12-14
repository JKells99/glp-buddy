import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule);

app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' }); // routes under /v1
app.enableCors({ origin: process.env.CORS_ORIGINS?.split(',') ?? [] });
app.enableShutdownHooks();

const docs = new DocumentBuilder().setTitle('GLP Buddy API').addBearerAuth().build();
SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, docs));

await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
