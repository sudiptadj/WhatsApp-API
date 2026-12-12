import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  fullName!: string;

  @IsEnum(['USERNAME', 'EMAIL'])
  identifierType!: 'USERNAME' | 'EMAIL';

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsEnum(['ADMIN', 'TEAM_LEADER', 'AGENT'])
  role!: 'ADMIN' | 'TEAM_LEADER' | 'AGENT';

  @IsOptional()
  @IsObject()
  permissions?: Record<string, { read: boolean; write: boolean }>;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maxDevices?: number;

  @IsOptional()
  @IsBoolean()
  roundRobinEnabled?: boolean;
}

export class CreateDelegatedAgentDto {
  @IsString()
  @IsNotEmpty()
  fullName!: string;

  @IsOptional()
  @IsEnum(['AGENT', 'TEAM_LEADER'])
  role?: 'AGENT' | 'TEAM_LEADER';

  @IsEnum(['USERNAME', 'EMAIL'])
  identifierType!: 'USERNAME' | 'EMAIL';

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsString()
  @MinLength(6)
  password!: string;
}

export class ApproveAgentDto {
  @IsOptional()
  @IsObject()
  permissions?: Record<string, { read: boolean; write: boolean; import?: boolean; export?: boolean }>;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maxDevices?: number;

  @IsOptional()
  @IsBoolean()
  roundRobinEnabled?: boolean;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsEnum(['ADMIN', 'TEAM_LEADER', 'AGENT'])
  role?: 'ADMIN' | 'TEAM_LEADER' | 'AGENT';

  @IsOptional()
  @IsObject()
  permissions?: Record<string, { read: boolean; write: boolean }>;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maxDevices?: number;

  @IsOptional()
  @IsBoolean()
  roundRobinEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  pendingAdminApproval?: boolean;
}

export class AdminResetPasswordDto {
  @IsString()
  @MinLength(6)
  newPassword!: string;
}

export class UpdateAccountPolicyDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  siteUrl?: string;

  @IsOptional()
  @IsString()
  defaultCurrency?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  idleTimeoutMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  fixedLogoutMinutes?: number | null;

  @IsOptional()
  @IsBoolean()
  numberMaskingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  maxActiveChatsEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  maxActiveChatsPerAgent?: number;

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(3600)
  roundRobinTimeoutSeconds?: number;
}
