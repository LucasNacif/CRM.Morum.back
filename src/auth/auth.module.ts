import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: config.get('JWT_EXPIRES_IN') ?? '30d' },
      }),
    }),
  ],
  controllers: [AuthController],
  // JwtAuthGuard se registra en AppModule, antes de BusinessGuard: el orden de los guards importa.
  providers: [AuthService],
})
export class AuthModule {}
