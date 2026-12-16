# DataDome Bypass

A tool to bypass DataDome bot protection, specifically designed for scraping **leboncoin.fr**. This project demonstrates how to generate valid DataDome cookies programmatically by intercepting browser fingerprinting signals.

## 📋 Overview

 This project reverse-engineers the DataDome tracking mechanism to generate valid authentication tokens (`jspl` payload) and obtain session cookies that allow automated requests to pass through the protection.

## 🚀 Features

- **Payload Generation**: Generates valid DataDome JavaScript payloads (`jspl`) using instrumented tracking scripts
- **Cookie Acquisition**: Automatically exchanges payloads for valid DataDome cookies from leboncoin's endpoint


