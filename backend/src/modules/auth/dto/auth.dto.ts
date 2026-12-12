import { IsIn, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  identifier!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @IsString()
  @MinLength(6)
  newPassword!: string;
}

export class ResetExpiredPasswordDto {
  @IsString()
  @IsNotEmpty()
  resetToken!: string;

  @IsString()
  @MinLength(6)
  newPassword!: string;
}

export class BrowserClosedDto {
  @IsOptional()
  @IsString()
  sessionId?: string;
}

export class UpdateAppearanceDto {
  @IsOptional()
  @IsIn(['dark', 'light'])
  mode?: 'dark' | 'light';

  @IsOptional()
  @IsIn(['meadow', 'emerald', 'cobalt', 'violet', 'amber'])
  theme?: 'meadow' | 'emerald' | 'cobalt' | 'violet' | 'amber';
}
